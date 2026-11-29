type BrandTheme = "light" | "dark";

export function naijaKoblasClerkAppearance(theme: BrandTheme) {
  const dark = theme === "dark";
  const palette = dark
    ? {
        primary: "#1e7f46", // white text 5.0:1 (was #20a052 at 3.4:1)
        primaryHover: "#18693a",
        text: "#f2f5f1",
        muted: "#a5b0a7",
        surface: "#141b16",
        input: "#0e1410",
        line: "rgba(232, 240, 233, .18)",
        gold: "#d2ad70",
      }
    : {
        primary: "#1b6b3c", // white text 6.4:1 (was #1e8f49 at 4.1:1)
        primaryHover: "#175c33",
        text: "#16271b",
        muted: "#68756c",
        surface: "#fffefa",
        input: "#f3f6f1",
        line: "rgba(22, 39, 27, .16)",
        gold: "#a77b36",
      };

  return {
    variables: {
      colorPrimary: palette.primary,
      colorTextOnPrimaryBackground: "#ffffff",
      borderRadius: "2px",
      fontFamily: '"DM Sans", sans-serif',
    },
    elements: {
      rootBox: { width: "100%" },
      card: {
        width: "100%",
        maxWidth: "100%",
        padding: "0",
        border: "0",
        borderRadius: "0",
        backgroundColor: "transparent",
        boxShadow: "none",
      },
      logoBox: { display: "none" },
      logoImage: { display: "none" },
      header: { alignItems: "flex-start", marginBottom: "18px", textAlign: "left" },
      headerTitle: {
        color: palette.text,
        fontFamily: "Syne, sans-serif",
        fontSize: "19px",
        fontWeight: 700,
        letterSpacing: "-.035em",
      },
      headerSubtitle: {
        color: palette.muted,
        fontFamily: '"DM Sans", sans-serif',
        fontSize: "12px",
        lineHeight: "1.55",
      },
      formFieldRow: { marginBottom: "13px" },
      formFieldLabel: {
        color: palette.muted,
        fontFamily: '"DM Sans", sans-serif',
        fontSize: "10px",
        fontWeight: 700,
        letterSpacing: ".08em",
        textTransform: "uppercase",
      },
      formFieldInput: {
        minHeight: "46px",
        padding: "0 13px",
        border: `1px solid ${palette.line}`,
        borderRadius: "2px",
        backgroundColor: palette.input,
        color: palette.text,
        fontFamily: '"DM Sans", sans-serif',
        fontSize: "13px",
        boxShadow: "none",
        transition: "border-color .18s ease, box-shadow .18s ease",
        "&:hover": { borderColor: palette.primary },
        "&:focus": { borderColor: palette.primary, boxShadow: `0 0 0 1px ${palette.primary}` },
      },
      formFieldInputShowPasswordButton: {
        color: palette.muted,
        "&:hover": { color: palette.text },
      },
      formFieldAction: { color: palette.primary, fontFamily: '"DM Sans", sans-serif', fontSize: "11px", fontWeight: 700 },
      formFieldErrorText: { fontFamily: '"DM Sans", sans-serif', fontSize: "11px" },
      formFieldHintText: { color: palette.muted, fontFamily: '"DM Sans", sans-serif', fontSize: "11px" },
      formButtonPrimary: {
        minHeight: "46px",
        padding: "0 18px",
        border: "1px solid transparent",
        borderRadius: "2px",
        backgroundColor: palette.primary,
        color: "#ffffff",
        fontFamily: '"DM Sans", sans-serif',
        fontSize: "10px",
        fontWeight: 800,
        letterSpacing: ".13em",
        textTransform: "uppercase",
        boxShadow: "0 10px 24px rgba(15, 77, 36, .18)",
        transition: "background-color .18s ease, transform .18s ease, box-shadow .18s ease",
        "&:hover": { backgroundColor: palette.primaryHover, transform: "translateY(-1px)" },
        "&:focus-visible": { outline: `2px solid ${palette.gold}`, outlineOffset: "3px" },
      },
      dividerLine: { backgroundColor: palette.line },
      dividerText: { color: palette.muted, fontFamily: '"DM Sans", sans-serif', fontSize: "10px" },
      socialButtonsBlockButton: {
        minHeight: "44px",
        border: `1px solid ${palette.line}`,
        borderRadius: "2px",
        backgroundColor: palette.surface,
        color: palette.text,
        fontFamily: '"DM Sans", sans-serif',
      },
      footerAction: { display: "none" },
      footerActionText: { color: palette.muted, fontFamily: '"DM Sans", sans-serif', fontSize: "11px" },
      footerActionLink: { color: palette.gold, fontFamily: '"DM Sans", sans-serif', fontWeight: 700 },
      footer: { display: "none" },
      otpCodeFieldInput: {
        border: `1px solid ${palette.line}`,
        borderRadius: "2px",
        backgroundColor: palette.input,
        color: palette.text,
      },
    },
  };
}
