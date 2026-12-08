import nodemailer from "nodemailer";
import type { AppConfig } from "./config.js";
import { log, logWarn } from "./logger.js";
import type { AppliedJobRecord, RunSlot } from "./state.js";

export interface RunReportData {
  date: string;
  slot: RunSlot;
  resumeFilename: string;
  resumeStatus: string;
  naukriAppliedThisRun: number;
  linkedinAppliedThisRun: number;
  appliedToday: AppliedJobRecord[];
  errors: string[];
}

export async function sendRunReport(
  config: AppConfig,
  report: RunReportData,
): Promise<void> {
  const hasResend = Boolean(config.reportEmail && config.resendApiKey);
  const hasSmtp = Boolean(config.reportEmail && config.smtpUser && config.smtpPass);

  if (!hasResend && !hasSmtp) {
    log(
      "Email report skipped (set REPORT_EMAIL and RESEND_API_KEY via 'npm run setup' to enable).",
    );
    return;
  }

  const naukriToday = report.appliedToday.filter((j) => !j.jobId.startsWith("li:"));
  const linkedinToday = report.appliedToday.filter((j) => j.jobId.startsWith("li:"));
  const totalToday = report.appliedToday.length;

  const subject = `[Career Automation] ${report.date} (${report.slot.toUpperCase()}): ${totalToday} jobs applied today`;

  const jobListText =
    report.appliedToday.length === 0
      ? "No new applications submitted today."
      : report.appliedToday
          .map(
            (job, idx) =>
              `${idx + 1}. [${job.jobId.startsWith("li:") ? "LinkedIn" : "Naukri"}] ${job.title} @ ${job.company} (${job.location || "N/A"}) — Score ${job.score}/100\n   ${job.url}`,
          )
          .join("\n");

  const textBody = [
    `Naukri & LinkedIn Career Automation Report (${report.date} - ${report.slot.toUpperCase()} run)`,
    "",
    `Resume File       : ${report.resumeFilename}`,
    `Resume Status     : ${report.resumeStatus}`,
    `Naukri Applied    : ${report.naukriAppliedThisRun} this run (${naukriToday.length} total today)`,
    `LinkedIn Applied  : ${report.linkedinAppliedThisRun} this run (${linkedinToday.length} total today)`,
    `Total Applied Day : ${totalToday}`,
    "",
    "Jobs Applied Today:",
    jobListText,
    report.errors.length > 0 ? `\nWarnings/Errors:\n- ${report.errors.join("\n- ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const jobRowsHtml =
    report.appliedToday.length === 0
      ? "<p>No new applications submitted today.</p>"
      : `<ul>${report.appliedToday
          .map(
            (job) =>
              `<li><strong>[${job.jobId.startsWith("li:") ? "LinkedIn" : "Naukri"}]</strong> <a href="${job.url}">${job.title}</a> @ ${job.company} (${job.location || "N/A"}) — Match ${job.score}/100</li>`,
          )
          .join("")}</ul>`;

  const htmlBody = `
    <h2>Career Automation Report (${report.date} — ${report.slot.toUpperCase()})</h2>
    <p><strong>Resume:</strong> ${report.resumeFilename} (${report.resumeStatus})</p>
    <ul>
      <li><strong>Naukri applied:</strong> ${report.naukriAppliedThisRun} this run (${naukriToday.length} total today)</li>
      <li><strong>LinkedIn applied:</strong> ${report.linkedinAppliedThisRun} this run (${linkedinToday.length} total today)</li>
      <li><strong>Total applied today:</strong> ${totalToday}</li>
    </ul>
    <h3>Jobs Applied Today</h3>
    ${jobRowsHtml}
    ${
      report.errors.length > 0
        ? `<h3>Warnings / Errors</h3><ul>${report.errors.map((e) => `<li>${e}</li>`).join("")}</ul>`
        : ""
    }
  `;

  try {
    if (hasResend) {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.resendApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: config.resendFrom,
          to: [config.reportEmail],
          subject,
          text: textBody,
          html: htmlBody,
        }),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        throw new Error(`Resend API ${response.status}: ${errBody}`);
      }

      log(`Daily report email sent via Resend to ${config.reportEmail}.`);
      return;
    }

    const transporter = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpPort === 465,
      auth: {
        user: config.smtpUser,
        pass: config.smtpPass,
      },
    });

    await transporter.sendMail({
      from: config.smtpUser,
      to: config.reportEmail,
      subject,
      text: textBody,
      html: htmlBody,
    });

    log(`Daily report email sent via SMTP to ${config.reportEmail}.`);
  } catch (error) {
    logWarn(
      `Failed to send email report: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
