import { and, count, desc, eq, inArray, max, sql } from "drizzle-orm";
import {
  accountAuditEvents,
  artisanProfiles,
  policyAcceptances,
  policyVersions,
  sellerApplications,
  userNotifications,
  users,
  verificationEvidence,
  type VerificationEvidenceKind,
} from "../drizzle/schema";
import { CommerceValidationError, getDb } from "./db";
import {
  applicationReference,
  applicationStage,
  isApplicationEditable,
  MAX_VERIFICATION_EVIDENCE_FILES,
  missingForSubmission,
  SELLER_AGREEMENT_POLICY_KEY,
} from "./commerce/artisan-application";
import { notificationEventKey } from "./commerce/notifications";

async function requireDb() {
  const database = await getDb();
  if (!database) throw new Error("Database is not available");
  return database;
}

export type ArtisanApplicationInput = {
  legalName: string;
  phone: string;
  businessName: string;
  craftSummary: string;
  city: string;
  registrationStatus: "registered" | "informal";
  cacNumber: string | null;
  state: string;
  workshopAddress: string;
  specialisation: string;
  yearsExperience: number;
  productionMethods: string;
  socialLinks: string[];
};

const REVIEW_HISTORY_EVENTS = [
  "seller_access_requested",
  "seller_application_submitted",
  "artisan_application_saved",
  "artisan_application_submitted",
  "artisan_info_requested",
  "seller_application_status_changed",
] as const;

export async function getCurrentPolicy(policyKey: string) {
  const database = await requireDb();
  const rows = await database.select().from(policyVersions)
    .where(eq(policyVersions.policyKey, policyKey)).orderBy(desc(policyVersions.version)).limit(1);
  return rows[0] ?? null;
}

export async function listPolicyVersions() {
  const database = await requireDb();
  return database.select({
    id: policyVersions.id, policyKey: policyVersions.policyKey, version: policyVersions.version, title: policyVersions.title,
    body: policyVersions.body, effectiveAt: policyVersions.effectiveAt, publishedBy: users.email,
  }).from(policyVersions).leftJoin(users, eq(policyVersions.publishedByUserId, users.id))
    .orderBy(policyVersions.policyKey, desc(policyVersions.version));
}

/** Publishing never edits an earlier version: it adds the next version number for that policy. */
export async function publishPolicyVersion(input: { policyKey: string; title: string; body: string; publishedByUserId: number }) {
  const database = await requireDb();
  return database.transaction(async tx => {
    // Serialise publishers of the same policy so two admins cannot claim the same version number.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`policy:${input.policyKey}`}))`);
    const latest = await tx.select({ version: max(policyVersions.version) }).from(policyVersions)
      .where(eq(policyVersions.policyKey, input.policyKey));
    const version = (latest[0]?.version ?? 0) + 1;
    const inserted = await tx.insert(policyVersions).values({ ...input, version }).returning();
    await tx.insert(accountAuditEvents).values({
      actorUserId: input.publishedByUserId,
      eventType: "policy_version_published",
      metadata: { policyKey: input.policyKey, version, policyVersionId: inserted[0]!.id },
    });
    return inserted[0]!;
  });
}

type Queryable = Pick<Awaited<ReturnType<typeof requireDb>>, "select">;

async function loadApplication(database: Queryable, userId: number) {
  const rows = await database.select({ application: sellerApplications, profile: artisanProfiles })
    .from(sellerApplications).leftJoin(artisanProfiles, eq(artisanProfiles.applicationId, sellerApplications.id))
    .where(eq(sellerApplications.userId, userId)).limit(1);
  return rows[0] ?? null;
}

async function acceptedVersionIds(database: Queryable, userId: number) {
  const rows = await database.select({ id: policyAcceptances.policyVersionId, acceptedAt: policyAcceptances.acceptedAt })
    .from(policyAcceptances).where(eq(policyAcceptances.userId, userId));
  return new Map(rows.map(row => [row.id, row.acceptedAt]));
}

/** Everything the applicant's form needs. Evidence rows carry no URLs; the router signs them. */
export async function getMyArtisanApplication(userId: number) {
  const database = await requireDb();
  const record = await loadApplication(database, userId);
  const agreement = await getCurrentPolicy(SELLER_AGREEMENT_POLICY_KEY);
  const accepted = await acceptedVersionIds(database, userId);
  const evidence = record
    ? await database.select().from(verificationEvidence)
      .where(eq(verificationEvidence.applicationId, record.application.id)).orderBy(verificationEvidence.createdAt)
    : [];
  const status = record?.application.status ?? null;
  return {
    application: record?.application ?? null,
    profile: record?.profile ?? null,
    reference: record ? applicationReference(record.application.id) : null,
    stage: status ? applicationStage(status, record!.profile) : null,
    editable: status ? isApplicationEditable(status, record!.profile) : true,
    evidence,
    agreement,
    agreementAcceptedAt: agreement ? accepted.get(agreement.id) ?? null : null,
    missing: missingForSubmission({
      hasProfile: Boolean(record?.profile),
      portfolioCount: evidence.filter(item => item.kind === "portfolio").length,
      currentAgreementVersionId: agreement?.id ?? null,
      acceptedAgreementVersionId: agreement && accepted.has(agreement.id) ? agreement.id : null,
    }),
  };
}

/** Creates or updates a draft (or an application returned for more information). Never submits it. */
export async function saveArtisanApplication(userId: number, input: ArtisanApplicationInput) {
  const database = await requireDb();
  return database.transaction(async tx => {
    const accounts = await tx.select({ role: users.role, email: users.email }).from(users).where(eq(users.id, userId)).limit(1).for("update");
    const account = accounts[0];
    if (!account?.email) throw new CommerceValidationError("A verified email is required before applying to sell.");
    if (account.role === "staff" || account.role === "admin") {
      throw new CommerceValidationError("Administrator and staff accounts cannot apply to become sellers.");
    }
    const existing = await loadApplication(tx, userId);
    if (existing && !isApplicationEditable(existing.application.status, existing.profile)) {
      throw new CommerceValidationError(existing.application.status === "pending"
        ? "Your application is with our reviewers and can't be changed right now."
        : "This seller application can no longer be changed. Contact NaijaKoblas support.");
    }
    const { registrationStatus, cacNumber, state, workshopAddress, specialisation, yearsExperience, productionMethods, socialLinks, ...core } = input;
    const now = new Date();
    let applicationId = existing?.application.id;
    if (applicationId) {
      await tx.update(sellerApplications).set({ ...core, email: account.email, updatedAt: now }).where(eq(sellerApplications.id, applicationId));
    } else {
      const inserted = await tx.insert(sellerApplications).values({ ...core, userId, email: account.email, status: "pending" }).returning({ id: sellerApplications.id });
      applicationId = inserted[0]!.id;
    }
    const profile = { registrationStatus, cacNumber, state, workshopAddress, specialisation, yearsExperience, productionMethods, socialLinks, updatedAt: now };
    await tx.insert(artisanProfiles).values({ applicationId, ...profile })
      .onConflictDoUpdate({ target: artisanProfiles.applicationId, set: profile });
    await tx.insert(accountAuditEvents).values({
      actorUserId: userId, targetUserId: userId, eventType: "artisan_application_saved", metadata: { applicationId },
    });
    return { applicationId, reference: applicationReference(applicationId) };
  });
}

/** Records agreement acceptance and sends the application to reviewers, all or nothing. */
export async function submitArtisanApplication(userId: number, agreementVersionId: number) {
  const database = await requireDb();
  const result = await database.transaction(async tx => {
    const rows = await tx.select({ application: sellerApplications, profile: artisanProfiles })
      .from(sellerApplications).leftJoin(artisanProfiles, eq(artisanProfiles.applicationId, sellerApplications.id))
      .where(eq(sellerApplications.userId, userId)).limit(1).for("update", { of: sellerApplications });
    const record = rows[0];
    if (!record) throw new CommerceValidationError("Save your application details first.");
    if (!isApplicationEditable(record.application.status, record.profile)) {
      throw new CommerceValidationError("This application has already been submitted.");
    }
    const agreement = (await tx.select().from(policyVersions)
      .where(eq(policyVersions.policyKey, SELLER_AGREEMENT_POLICY_KEY)).orderBy(desc(policyVersions.version)).limit(1))[0];
    if (agreement && agreement.id !== agreementVersionId) {
      throw new CommerceValidationError("The seller agreement was updated. Please read the current version and accept it.");
    }
    const portfolio = await tx.select({ n: count() }).from(verificationEvidence)
      .where(and(eq(verificationEvidence.applicationId, record.application.id), eq(verificationEvidence.kind, "portfolio")));
    const missing = missingForSubmission({
      hasProfile: Boolean(record.profile),
      portfolioCount: Number(portfolio[0]?.n ?? 0),
      currentAgreementVersionId: agreement?.id ?? null,
      acceptedAgreementVersionId: agreement?.id ?? null,
    });
    if (missing.length) throw new CommerceValidationError(missing.join(" "));

    const now = new Date();
    await tx.insert(policyAcceptances).values({ userId, policyVersionId: agreement!.id, acceptedAt: now }).onConflictDoNothing();
    await tx.update(artisanProfiles).set({ submittedAt: now, infoRequestedAt: null, updatedAt: now })
      .where(eq(artisanProfiles.applicationId, record.application.id));
    await tx.update(sellerApplications).set({ updatedAt: now }).where(eq(sellerApplications.id, record.application.id));
    const resubmission = Boolean(record.profile?.infoRequestedAt);
    await tx.insert(accountAuditEvents).values({
      actorUserId: userId, targetUserId: userId, eventType: "artisan_application_submitted",
      metadata: { applicationId: record.application.id, agreementVersionId: agreement!.id, agreementVersion: agreement!.version, resubmission },
    });
    const reference = applicationReference(record.application.id);
    const reviewers = await tx.select({ id: users.id, role: users.role }).from(users).where(inArray(users.role, ["staff", "admin"]));
    await tx.insert(userNotifications).values([
      ...reviewers.map(reviewer => ({
        recipientUserId: reviewer.id,
        eventKey: notificationEventKey("artisan-application", record.application.id, "submitted", now.getTime()),
        category: "seller_application",
        title: resubmission ? "Artisan application updated" : "New artisan application",
        message: `${record.application.businessName} (${reference}) is ready for verification review.`,
        href: reviewer.role === "admin" ? "/admin/sellers" : "/staff",
      })),
      {
        recipientUserId: userId,
        eventKey: notificationEventKey("artisan-application", record.application.id, "received", now.getTime()),
        category: "seller_application",
        title: "Application received",
        message: `Your application ${reference} is with our reviewers. We'll let you know their decision.`,
        href: "/seller/apply",
      },
    ]).onConflictDoNothing();
    return { reference, email: record.application.email, name: record.application.legalName };
  });
  return result;
}

/** The applicant's editable application id and current evidence count, or a reason uploads are closed. */
export async function getEvidenceUploadTarget(userId: number) {
  const database = await requireDb();
  const record = await loadApplication(database, userId);
  if (!record) return { ok: false as const, error: "Save your application details before adding photos." };
  if (!isApplicationEditable(record.application.status, record.profile)) {
    return { ok: false as const, error: "Photos can't be changed while your application is under review." };
  }
  return { ok: true as const, applicationId: record.application.id };
}

export async function addVerificationEvidence(userId: number, input: { kind: VerificationEvidenceKind; publicId: string; format: string; bytes: number }) {
  const database = await requireDb();
  return database.transaction(async tx => {
    const rows = await tx.select({ application: sellerApplications, profile: artisanProfiles })
      .from(sellerApplications).leftJoin(artisanProfiles, eq(artisanProfiles.applicationId, sellerApplications.id))
      .where(eq(sellerApplications.userId, userId)).limit(1).for("update", { of: sellerApplications });
    const record = rows[0];
    if (!record || !isApplicationEditable(record.application.status, record.profile)) return null;
    const existing = await tx.select({ n: count() }).from(verificationEvidence).where(eq(verificationEvidence.applicationId, record.application.id));
    if (Number(existing[0]?.n ?? 0) >= MAX_VERIFICATION_EVIDENCE_FILES) return null;
    const inserted = await tx.insert(verificationEvidence).values({ applicationId: record.application.id, ...input }).returning();
    return inserted[0]!;
  });
}

/** Returns the storage id to destroy, or null when the file is not the caller's or is locked for review. */
export async function deleteVerificationEvidence(userId: number, evidenceId: number) {
  const database = await requireDb();
  return database.transaction(async tx => {
    const rows = await tx.select({ evidence: verificationEvidence, application: sellerApplications, profile: artisanProfiles })
      .from(verificationEvidence)
      .innerJoin(sellerApplications, eq(sellerApplications.id, verificationEvidence.applicationId))
      .leftJoin(artisanProfiles, eq(artisanProfiles.applicationId, sellerApplications.id))
      .where(and(eq(verificationEvidence.id, evidenceId), eq(sellerApplications.userId, userId))).limit(1);
    const record = rows[0];
    if (!record || !isApplicationEditable(record.application.status, record.profile)) return null;
    await tx.delete(verificationEvidence).where(eq(verificationEvidence.id, evidenceId));
    return record.evidence;
  });
}

/** Reviewer view of one application. Opening it is logged because it exposes identity evidence. */
export async function getApplicationForReview(applicationId: number, reviewerUserId: number) {
  const database = await requireDb();
  const rows = await database.select({
    application: sellerApplications,
    profile: artisanProfiles,
    applicant: { id: users.id, name: users.name, email: users.email, role: users.role },
  }).from(sellerApplications)
    .innerJoin(users, eq(users.id, sellerApplications.userId))
    .leftJoin(artisanProfiles, eq(artisanProfiles.applicationId, sellerApplications.id))
    .where(eq(sellerApplications.id, applicationId)).limit(1);
  const record = rows[0];
  if (!record) return null;
  const evidence = await database.select().from(verificationEvidence)
    .where(eq(verificationEvidence.applicationId, applicationId)).orderBy(verificationEvidence.kind, verificationEvidence.createdAt);
  const agreements = await database.select({
    version: policyVersions.version, title: policyVersions.title, acceptedAt: policyAcceptances.acceptedAt,
  }).from(policyAcceptances).innerJoin(policyVersions, eq(policyVersions.id, policyAcceptances.policyVersionId))
    .where(and(eq(policyAcceptances.userId, record.applicant.id), eq(policyVersions.policyKey, SELLER_AGREEMENT_POLICY_KEY)))
    .orderBy(desc(policyAcceptances.acceptedAt));
  const history = await database.select({
    eventType: accountAuditEvents.eventType, metadata: accountAuditEvents.metadata, createdAt: accountAuditEvents.createdAt,
    actorEmail: users.email,
  }).from(accountAuditEvents).leftJoin(users, eq(users.id, accountAuditEvents.actorUserId))
    .where(and(eq(accountAuditEvents.targetUserId, record.applicant.id), inArray(accountAuditEvents.eventType, [...REVIEW_HISTORY_EVENTS])))
    .orderBy(desc(accountAuditEvents.createdAt)).limit(50);
  await database.insert(accountAuditEvents).values({
    actorUserId: reviewerUserId, targetUserId: record.applicant.id, eventType: "verification_evidence_viewed",
    metadata: { applicationId, evidenceCount: evidence.length },
  });
  return {
    ...record,
    reference: applicationReference(applicationId),
    stage: applicationStage(record.application.status, record.profile),
    evidence,
    agreements,
    history,
  };
}

/** Sends a submitted application back to the applicant with a note; the database status stays pending. */
export async function requestApplicationInfo(input: { applicationId: number; reviewerUserId: number; note: string }) {
  const database = await requireDb();
  return database.transaction(async tx => {
    const rows = await tx.select({ application: sellerApplications, profile: artisanProfiles })
      .from(sellerApplications).innerJoin(artisanProfiles, eq(artisanProfiles.applicationId, sellerApplications.id))
      .where(eq(sellerApplications.id, input.applicationId)).limit(1).for("update", { of: sellerApplications });
    const record = rows[0];
    if (!record || applicationStage(record.application.status, record.profile) !== "in_review") return null;
    const now = new Date();
    await tx.update(artisanProfiles).set({ infoRequestedAt: now, infoRequestNote: input.note, updatedAt: now })
      .where(eq(artisanProfiles.applicationId, input.applicationId));
    await tx.update(sellerApplications).set({ reviewNote: input.note, reviewedByUserId: input.reviewerUserId, reviewedAt: now, updatedAt: now })
      .where(eq(sellerApplications.id, input.applicationId));
    await tx.insert(accountAuditEvents).values({
      actorUserId: input.reviewerUserId, targetUserId: record.application.userId, eventType: "artisan_info_requested",
      metadata: { applicationId: input.applicationId, note: input.note },
    });
    await tx.insert(userNotifications).values({
      recipientUserId: record.application.userId,
      eventKey: notificationEventKey("artisan-application", input.applicationId, "info", now.getTime()),
      category: "seller_application",
      title: "More information needed",
      message: input.note.slice(0, 500),
      href: "/seller/apply",
    }).onConflictDoNothing();
    return { reference: applicationReference(input.applicationId), email: record.application.email, name: record.application.legalName };
  });
}
