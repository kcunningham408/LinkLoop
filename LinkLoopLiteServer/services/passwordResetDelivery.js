const axios = require('axios');

async function sendEmailCode(email, code) {
  // RESET_FROM_EMAIL is accepted during the transition from the original
  // LinkLoop variable name; RESEND_FROM_EMAIL matches the existing SubHook setup.
  const from = process.env.RESEND_FROM_EMAIL || process.env.RESET_FROM_EMAIL;
  if (!process.env.RESEND_API_KEY || !from) return false;

  const response = await axios.post('https://api.resend.com/emails', {
    from,
    to: [email],
    subject: 'Your LinkLoop password reset code',
    text: `Your LinkLoop password reset code is ${code}. It expires in 15 minutes. If you did not request this, you can ignore this message.`,
    html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:480px;margin:0 auto;padding:32px">
      <h2 style="color:#4A90D9;margin:0 0 8px">∞ LinkLoop Password Reset</h2>
      <p style="color:#444;margin:0 0 24px">Here is your 6-digit reset code:</p>
      <div style="background:#f5f7fb;border-radius:12px;padding:24px;text-align:center;margin-bottom:24px">
        <span style="font-size:40px;font-weight:900;letter-spacing:10px;color:#4A90D9">${code}</span>
      </div>
      <p style="color:#777;font-size:13px">This code expires in 15 minutes. Do not share it with anyone.<br>If you did not request this, you can safely ignore this email.</p>
    </div>`,
  }, {
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
    timeout: 10000,
  });
  console.log(`[PasswordReset] Resend accepted delivery${response.data?.id ? ` (id ${response.data.id})` : ''}`);
  return true;
}

async function deliverPasswordResetCode(user, code) {
  if (!user || typeof user !== 'object') return false;
  if (user.email) return sendEmailCode(user.email, code);
  return false;
}

async function deliverEmailVerificationCode(email, code) {
  const from = process.env.RESEND_FROM_EMAIL || process.env.RESET_FROM_EMAIL;
  if (!process.env.RESEND_API_KEY || !from) return false;

  const response = await axios.post('https://api.resend.com/emails', {
    from,
    to: [email],
    subject: 'Verify your LinkLoop email',
    text: `Your LinkLoop email verification code is ${code}. It expires in 15 minutes.`,
    html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:480px;margin:0 auto;padding:32px">
      <h2 style="color:#4A90D9;margin:0 0 8px">∞ Verify Your LinkLoop Email</h2>
      <p style="color:#444;margin:0 0 24px">Enter this 6-digit code in LinkLoop:</p>
      <div style="background:#f5f7fb;border-radius:12px;padding:24px;text-align:center;margin-bottom:24px">
        <span style="font-size:40px;font-weight:900;letter-spacing:10px;color:#4A90D9">${code}</span>
      </div>
      <p style="color:#777;font-size:13px">This code expires in 15 minutes. Do not share it with anyone.</p>
    </div>`,
  }, {
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
    timeout: 10000,
  });
  console.log(`[EmailVerification] Resend accepted delivery${response.data?.id ? ` (id ${response.data.id})` : ''}`);
  return true;
}

module.exports = { deliverPasswordResetCode, deliverEmailVerificationCode };
