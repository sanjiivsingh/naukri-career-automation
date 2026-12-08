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
  allJobsToday: AppliedJobRecord[];
  errors: string[];
}

export async function sendRunReport(
  config: AppConfig,
  report: RunReportData,
): Promise<boolean> {
  const hasResend = Boolean(config.reportEmail && config.resendApiKey);
  const hasSmtp = Boolean(config.reportEmail && config.smtpUser && config.smtpPass);

  if (!hasResend && !hasSmtp) {
    log(
      "Email report skipped (set REPORT_EMAIL and RESEND_API_KEY via 'npm run setup' to enable).",
    );
    return false;
  }

  const naukriApplied = report.appliedToday.filter((j) => !j.jobId.startsWith("li:"));
  const linkedinApplied = report.appliedToday.filter((j) => j.jobId.startsWith("li:"));
  const totalToday = report.appliedToday.length;

  const skippedExternal = report.allJobsToday.filter((j) => j.status === "skipped_external");
  const skippedQuestionnaire = report.allJobsToday.filter(
    (j) => j.status === "skipped_questionnaire",
  );
  const alreadyApplied = report.allJobsToday.filter((j) => j.status === "already_applied");
  const failed = report.allJobsToday.filter((j) => j.status === "failed");

  const subject = `[Career Automation] ${report.date} Daily Report: ${totalToday} jobs applied`;

  const jobListText =
    report.appliedToday.length === 0
      ? "No new applications submitted today."
      : report.appliedToday
          .map(
            (job, idx) =>
              `${idx + 1}. [${job.jobId.startsWith("li:") ? "LinkedIn" : "Naukri"}] ${job.title} @ ${job.company}\n` +
              `   Location: ${job.location || "N/A"} | Match: ${job.score}/100 | Skills: ${job.matchedSkills.join(", ") || "N/A"}\n` +
              `   URL: ${job.url}`,
          )
          .join("\n");

  const textBody = [
    `Daily Career Automation Report (${report.date})`,
    "",
    `Resume File            : ${report.resumeFilename}`,
    `Resume Status          : ${report.resumeStatus}`,
    `Naukri Applied Today   : ${naukriApplied.length}`,
    `LinkedIn Applied Today : ${linkedinApplied.length}`,
    `Total Applied Today    : ${totalToday}`,
    `Skipped (External)     : ${skippedExternal.length}`,
    `Skipped (Questionnaire): ${skippedQuestionnaire.length}`,
    `Already Applied        : ${alreadyApplied.length}`,
    `Failed                 : ${failed.length}`,
    "",
    "=== Actual Jobs Applied Today ===",
    jobListText,
    report.errors.length > 0 ? `\nWarnings/Errors:\n- ${report.errors.join("\n- ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const jobRowsHtml =
    report.appliedToday.length === 0
      ? "<p>No new applications submitted today.</p>"
      : `<table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;font-family:sans-serif;font-size:13px;">
          <thead>
            <tr style="background:#f4f4f5;">
              <th align="left">Platform</th>
              <th align="left">Role</th>
              <th align="left">Company</th>
              <th align="left">Location</th>
              <th align="left">Score</th>
              <th align="left">Matched Skills</th>
            </tr>
          </thead>
          <tbody>
            ${report.appliedToday
              .map(
                (job) =>
                  `<tr>
                    <td>${job.jobId.startsWith("li:") ? "LinkedIn" : "Naukri"}</td>
                    <td><a href="${job.url}">${job.title}</a></td>
                    <td>${job.company}</td>
                    <td>${job.location || "N/A"}</td>
                    <td>${job.score}/100</td>
                    <td>${job.matchedSkills.slice(0, 6).join(", ")}</td>
                  </tr>`,
              )
              .join("")}
          </tbody>
        </table>`;

  const htmlBody = `
    <div style="font-family:sans-serif;line-height:1.5;">
      <h2>Daily Career Automation Report (${report.date})</h2>
      <p><strong>Resume:</strong> ${report.resumeFilename} (${report.resumeStatus})</p>
      <ul>
        <li><strong>Total jobs applied today:</strong> ${totalToday} (Naukri: ${naukriApplied.length}, LinkedIn: ${linkedinApplied.length})</li>
        <li><strong>Skipped (External company site):</strong> ${skippedExternal.length}</li>
        <li><strong>Skipped (Custom questionnaire):</strong> ${skippedQuestionnaire.length}</li>
        <li><strong>Already applied:</strong> ${alreadyApplied.length}</li>
        <li><strong>Failed:</strong> ${failed.length}</li>
      </ul>
      <h3>Actual Jobs Applied Today</h3>
      ${jobRowsHtml}
      ${
        report.errors.length > 0
          ? `<h3>Warnings / Errors</h3><ul>${report.errors.map((e) => `<li>${e}</li>`).join("")}</ul>`
          : ""
      }
    </div>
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
      return true;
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
    return true;
  } catch (error) {
    logWarn(
      `Failed to send email report: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  }
}
