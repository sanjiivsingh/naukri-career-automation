import nodemailer from "nodemailer";
import type { AppConfig } from "./config.js";
import { log, logWarn } from "./logger.js";
import type { AppliedJobRecord, RunSlot } from "./state.js";
import type { MarketInsights } from "./trends.js";

const LOGO_URL =
  "https://raw.githubusercontent.com/sanjiivsingh/naukri-career-automation/main/assets/logo.png";

export interface RunReportData {
  date: string;
  slot: RunSlot;
  resumeFilename: string;
  resumeStatus: string;
  naukriAppliedThisRun: number;
  linkedinAppliedThisRun: number;
  appliedToday: AppliedJobRecord[];
  allJobsToday: AppliedJobRecord[];
  marketInsights?: MarketInsights;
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

  const unansweredJobs = skippedQuestionnaire.filter((j) => j.unansweredQuestion);
  const insights = report.marketInsights;
  const topSkill = insights?.topMarketSkills[0]?.skill.toUpperCase();

  const subject =
    totalToday > 0
      ? `👨‍💻 Naukri Career Automation Digest (${report.date}): ${totalToday} Applied${topSkill ? ` · ${topSkill} Trending` : ""}`
      : `👨‍💻 Naukri Career Automation Digest (${report.date}): Market Trends & Application Summary`;

  const jobListText =
    report.appliedToday.length === 0
      ? "No new applications submitted today."
      : report.appliedToday
          .map(
            (job, idx) =>
              `${idx + 1}. [${job.jobId.startsWith("li:") ? "LinkedIn" : "Naukri"}] ${job.title} @ ${job.company}\n` +
              `   Location: ${job.location || "N/A"} | ATS Score: ${job.score}/100 | Matched: ${job.matchedSkills.join(", ") || "N/A"}\n` +
              `   Improve Score: ${job.improvementTip || (job.missingSkills?.length ? `Add skills: ${job.missingSkills.join(", ")}` : "Strong ATS match")}\n` +
              `   URL: ${job.url}`,
          )
          .join("\n");

  const trendsText =
    !insights || insights.totalJobsAnalyzed === 0
      ? ""
      : [
          "",
          `=== Market Trends & Resume Suggestions (${insights.totalJobsAnalyzed} jobs scanned) ===`,
          `Top In-Demand Skills : ${insights.topMarketSkills.map((s) => `${s.skill} (${s.percent}%)`).join(", ")}`,
          insights.missingKeywords.length > 0
            ? `Missing From Resume  : ${insights.missingKeywords.map((m) => `${m.skill} (${m.percent}%)`).join(", ")}`
            : "Missing From Resume  : None of the top market keywords are missing!",
          "",
          "Personal Resume Advice:",
          ...insights.recommendations.map((r) => `- ${r}`),
        ].join("\n");

  const unansweredText =
    unansweredJobs.length === 0
      ? ""
      : [
          "",
          "=== Unanswered Recruiter Questions (Action Needed) ===",
          ...unansweredJobs.map(
            (j, idx) =>
              `${idx + 1}. ${j.title} @ ${jobLabelCompany(j)}\n   Question: ${j.unansweredQuestion}` +
              (j.availableOptions?.length
                ? `\n   Options: ${j.availableOptions.join(" | ")}`
                : ""),
          ),
          "",
          "How to enable auto-answering for these in future runs:",
          "1. Open your terminal in the naukri-career-automation folder.",
          "2. Run: npm run setup",
          "3. Enter missing details (such as CURRENT_CTC, EXPECTED_CTC, NOTICE_PERIOD_DAYS, CURRENT_LOCATION, HIGHEST_QUALIFICATION, TOTAL_EXPERIENCE_YEARS).",
          "4. Save & exit — future runs will automatically pick up your new answers.",
        ].join("\n");

  const creditText = [
    "",
    "---",
    "👨‍💻 Sanjeev Kumar Singh",
    "Cloud & DevSecOps Engineer | Creator of Naukri Career Automation",
    "GitHub   : https://github.com/sanjiivsingh",
    "LinkedIn : https://www.linkedin.com/in/sanjiivsingh/",
    "Repo     : https://github.com/sanjiivsingh/naukri-career-automation",
  ].join("\n");

  const textBody = [
    `Naukri Career Automation Digest (${report.date})`,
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
    trendsText,
    unansweredText,
    report.errors.length > 0 ? `\nWarnings/Errors:\n- ${report.errors.join("\n- ")}` : "",
    creditText,
  ]
    .filter(Boolean)
    .join("\n");

  const jobRowsHtml =
    report.appliedToday.length === 0
      ? "<p>No new applications submitted today.</p>"
      : `<table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;font-family:sans-serif;font-size:13px;width:100%;">
          <thead>
            <tr style="background:#f4f4f5;">
              <th align="left">Platform</th>
              <th align="left">Role</th>
              <th align="left">Company</th>
              <th align="left">Location</th>
              <th align="left">ATS Score</th>
              <th align="left">Matched Skills</th>
              <th align="left">How to Improve Score</th>
            </tr>
          </thead>
          <tbody>
            ${report.appliedToday
              .map(
                (job) =>
                  `<tr>
                    <td>${job.jobId.startsWith("li:") ? "LinkedIn" : "Naukri"}</td>
                    <td><a href="${job.url}" style="color:#2563eb;text-decoration:none;">${job.title}</a></td>
                    <td>${job.company}</td>
                    <td>${job.location || "N/A"}</td>
                    <td><strong>${job.score}/100</strong></td>
                    <td>${job.matchedSkills.slice(0, 6).join(", ") || "—"}</td>
                    <td style="color:#92400e;">${job.improvementTip || (job.missingSkills?.length ? `Add: ${job.missingSkills.slice(0, 4).join(", ")}` : "Strong ATS match")}</td>
                  </tr>`,
              )
              .join("")}
          </tbody>
        </table>`;

  const trendsHtml =
    !insights || insights.totalJobsAnalyzed === 0
      ? ""
      : `
        <div style="background:#f0f9ff;border-left:4px solid #0284c7;padding:14px 16px;border-radius:6px;margin-top:18px;">
          <h3 style="margin:0 0 8px;color:#0c4a6e;">Market Trends &amp; Personal Resume Suggestions (${insights.totalJobsAnalyzed} jobs scanned)</h3>
          <p style="margin:4px 0;"><strong>Top In-Demand Skills Today:</strong> ${insights.topMarketSkills
            .map((s) => `<span style="background:#e0f2fe;padding:2px 6px;border-radius:4px;font-size:12px;">${s.skill} (${s.percent}%)</span>`)
            .join(" ")}</p>
          ${
            insights.missingKeywords.length > 0
              ? `<p style="margin:8px 0 4px;"><strong>Keywords Missing From Your Resume:</strong> ${insights.missingKeywords
                  .map((m) => `<span style="background:#fef3c7;color:#92400e;padding:2px 6px;border-radius:4px;font-size:12px;">${m.skill} (${m.percent}%)</span>`)
                  .join(" ")}</p>`
              : `<p style="margin:8px 0 4px;color:#065f46;"><strong>Great coverage:</strong> Your resume already covers the top in-demand keywords seen today.</p>`
          }
          <p style="margin:10px 0 4px;"><strong>My Suggestions to Boost Your Shortlisting:</strong></p>
          <ul style="margin:4px 0 0 18px;padding:0;">
            ${insights.recommendations.map((r) => `<li>${r}</li>`).join("")}
          </ul>
        </div>
      `;

  const unansweredHtml =
    unansweredJobs.length === 0
      ? ""
      : `
        <h3 style="margin-top:18px;">Unanswered Recruiter Questions (Action Needed)</h3>
        <ul>
          ${unansweredJobs
            .map(
              (j) =>
                `<li><strong>${j.title}</strong> @ ${j.company}<br/>
                 <em>Question:</em> ${j.unansweredQuestion}` +
                (j.availableOptions?.length
                  ? `<br/><em>Options:</em> ${j.availableOptions.join(" | ")}`
                  : "") +
                `</li>`,
            )
            .join("")}
        </ul>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;padding:12px;border-radius:6px;margin-top:8px;">
          <strong>How to update your answers so future runs apply automatically:</strong>
          <ol style="margin:6px 0 0 18px;padding:0;">
            <li>Open your terminal in the <code>naukri-career-automation</code> directory.</li>
            <li>Run <code>npm run setup</code>.</li>
            <li>Update your details (e.g., <code>CURRENT_CTC</code>, <code>EXPECTED_CTC</code>, <code>NOTICE_PERIOD_DAYS</code>, <code>CURRENT_LOCATION</code>, <code>HIGHEST_QUALIFICATION</code>, <code>TOTAL_EXPERIENCE_YEARS</code>).</li>
            <li>Press Enter to keep unchanged settings — the next scheduled run will use the updated <code>.env</code> automatically.</li>
          </ol>
        </div>
      `;

  const htmlBody = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.55;color:#111827;max-width:720px;margin:0 auto;">
      <table cellpadding="0" cellspacing="0" style="width:100%;margin-bottom:14px;border-bottom:1px solid #e2e8f0;padding-bottom:12px;">
        <tr>
          <td style="width:52px;vertical-align:middle;padding-right:12px;">
            <img src="${LOGO_URL}" alt="Naukri Career Automation" width="44" height="44" style="width:44px;height:44px;border-radius:10px;display:block;object-fit:cover;" />
          </td>
          <td style="vertical-align:middle;">
            <h2 style="margin:0;color:#0f172a;font-size:20px;">Naukri Career Automation Digest (${report.date})</h2>
            <div style="color:#475569;font-size:13px;margin-top:2px;"><strong>Resume:</strong> ${report.resumeFilename} (${report.resumeStatus})</div>
          </td>
        </tr>
      </table>
      <ul>
        <li><strong>Total jobs applied today:</strong> ${totalToday} (Naukri: ${naukriApplied.length}, LinkedIn: ${linkedinApplied.length})</li>
        <li><strong>Skipped (External company site):</strong> ${skippedExternal.length}</li>
        <li><strong>Skipped (Custom questionnaire):</strong> ${skippedQuestionnaire.length}</li>
        <li><strong>Already applied:</strong> ${alreadyApplied.length}</li>
        <li><strong>Failed:</strong> ${failed.length}</li>
      </ul>
      <h3>Actual Jobs Applied Today</h3>
      ${jobRowsHtml}
      ${trendsHtml}
      ${unansweredHtml}
      ${
        report.errors.length > 0
          ? `<h3>Warnings / Errors</h3><ul>${report.errors.map((e) => `<li>${e}</li>`).join("")}</ul>`
          : ""
      }

      <table cellpadding="0" cellspacing="0" style="margin-top:30px;border-top:2px solid #0f172a;width:100%;background:#f8fafc;border-radius:0 0 8px 8px;">
        <tr>
          <td style="padding:16px 18px;">
            <table cellpadding="0" cellspacing="0">
              <tr>
                <td style="vertical-align:top;padding-right:14px;">
                  <img src="https://github.com/sanjiivsingh.png?size=96" alt="Sanjeev Kumar Singh" width="48" height="48" style="width:48px;height:48px;border-radius:50%;border:2px solid #0f172a;display:block;object-fit:cover;" />
                </td>
                <td style="vertical-align:top;">
                  <div style="font-family:'Georgia','Times New Roman',serif;font-style:italic;font-size:19px;font-weight:700;color:#0f172a;letter-spacing:0.3px;">
                    Sanjeev Kumar Singh
                  </div>
                  <div style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:12px;color:#475569;margin:2px 0 10px;">
                    Cloud &amp; DevSecOps Engineer &bull; Creator of Naukri Career Automation
                  </div>
                  <div>
                    <a href="https://github.com/sanjiivsingh" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;padding:5px 12px;border-radius:5px;font-size:12px;font-weight:600;margin-right:6px;">
                      <img src="https://img.icons8.com/ios-glyphs/20/ffffff/github.png" alt="" width="13" height="13" style="vertical-align:middle;margin-right:5px;border:0;" />GitHub
                    </a>
                    <a href="https://www.linkedin.com/in/sanjiivsingh/" style="display:inline-block;background:#0a66c2;color:#ffffff;text-decoration:none;padding:5px 12px;border-radius:5px;font-size:12px;font-weight:600;margin-right:6px;">
                      <img src="https://img.icons8.com/ios-filled/20/ffffff/linkedin-2.png" alt="" width="13" height="13" style="vertical-align:middle;margin-right:5px;border:0;" />LinkedIn
                    </a>
                    <a href="https://github.com/sanjiivsingh/naukri-career-automation" style="display:inline-block;background:#ffffff;color:#0f172a;text-decoration:none;padding:5px 12px;border-radius:5px;font-size:12px;font-weight:600;border:1px solid #cbd5e1;">
                      <img src="${LOGO_URL}" alt="" width="14" height="14" style="vertical-align:middle;margin-right:5px;border-radius:3px;border:0;" />⭐ Star on GitHub
                    </a>
                  </div>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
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

function jobLabelCompany(j: AppliedJobRecord): string {
  return j.company || "Unknown Company";
}
