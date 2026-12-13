import { Resend } from "resend";

/** Sends the sign-in email: the code to type into the installed app, and a link for the browser. */
export async function sendLoginEmail(email: string, code: string) {
  const appUrl = process.env.APP_URL ?? "http://localhost:3000";
  const link = `${appUrl}/login?email=${encodeURIComponent(email)}&code=${code}`;
  const key = process.env.RESEND_API_KEY;

  if (!key) {
    const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(appUrl);
    if (process.env.NODE_ENV === "production" && !local) throw new Error("RESEND_API_KEY is not set");
    // Running on this computer only: no email provider, so show the code in the server console.
    console.log(`[dev] sign-in code for ${email}: ${code}`);
    return;
  }

  const text = [
    `Your Home OS sign-in code is ${code}`,
    "",
    "Type it into the Home OS app. It works once and expires in 10 minutes.",
    "",
    `Or, if you are signing in from a browser, open this link: ${link}`,
    "",
    "If you did not ask for this, you can ignore this email.",
  ].join("\n");

  const html = `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#1d2621">
  <p>Your Home OS sign-in code is</p>
  <p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:8px 0">${code}</p>
  <p>Type it into the Home OS app. It works once and expires in 10 minutes.</p>
  <p>Signing in from a browser instead? <a href="${link}">Open this link</a>.</p>
  <p style="color:#5b6660;font-size:14px">If you did not ask for this, you can ignore this email.</p>
</div>`;

  const { error } = await new Resend(key).emails.send({
    from: process.env.EMAIL_FROM ?? "Home OS <onboarding@resend.dev>",
    to: email,
    subject: `Home OS sign-in code: ${code}`,
    text,
    html,
  });
  if (error) throw new Error(`sign-in email failed: ${error.message}`);
}
