import nodemailer from "nodemailer";

let transporter;
const configured = () => process.env.EMAIL_USER && process.env.EMAIL_PASS;
const getTransporter = () =>
  (transporter ??= nodemailer.createTransport({
    service: "gmail",
    auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
  }));

const fmt = (d) => new Date(d).toISOString().slice(0, 10);

async function send(to, subject, html) {
  if (!configured()) return;
  try {
    await getTransporter().sendMail({
      from: `"Equipment Rental" <${process.env.EMAIL_USER}>`,
      to,
      subject,
      html,
    });
  } catch (e) {
    console.error("Email failed:", e.message);
  }
}

export async function sendBookingCompletedEmails(b) {
  const details = `
    <p><b>Equipment:</b> ${b.equipmentName}</p>
    <p><b>Rental period:</b> ${fmt(b.startDate)} to ${fmt(b.endDate)}</p>
    <p><b>Quantity:</b> ${b.quantity}</p>
    <p><b>Total amount:</b> $${b.totalAmount}</p>`;

  await Promise.allSettled([
    send(
      b.customer.email,
      "Your rental is completed",
      `<h2>Hi ${b.customer.name},</h2><p>Your rental has been completed. Thank you for renting with us!</p>${details}`
    ),
    send(
      b.ownerEmail,
      "A rental of your equipment is completed",
      `<h2>Hi ${b.ownerName},</h2><p>A rental by ${b.customer.name} has been completed.</p>${details}`
    ),
  ]);
}