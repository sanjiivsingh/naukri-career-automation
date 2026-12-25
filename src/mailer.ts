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
  profileOnlyMode?: boolean;
  performedActions?: string[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function summarizeWarning(raw: string): string {
  const firstLine = raw.split(/\r?\n/)[0]?.trim() ?? raw.trim();
  const withoutCallLog = firstLine.replace(/\s*Call log:.*$/i, "").trim();
  return withoutCallLog.length > 220
    ? `${withoutCallLog.slice(0, 217)}...`
    : withoutCallLog;
}

function scoreBadgeStyle(score: number): string {
  if (score >= 70) return "background:#dcfce7;color:#166534;";
  if (score >= 45) return "background:#dbeafe;color:#1e40af;";
  return "background:#fef3c7;color:#92400e;";
}

function groupUnansweredQuestions(records: AppliedJobRecord[]): Array<{
  question: string;
  options: string[];
  count: number;
}> {
  const map = new Map<string, { question: string; options: string[]; count: number }>();
  for (const r of records) {
    if (!r.unansweredQuestion) continue;
    const key = r.unansweredQuestion.toLowerCase().replace(/\s+/g, " ").trim();
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(key, {
        question: r.unansweredQuestion,
        options: r.availableOptions ?? [],
        count: 1,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count);
}

export async function sendRunReport(
  config: AppConfig,
  report: RunReportData,
): Promise<boolean> {
  const hasResend = Boolean(config.reportEmail && config.resendApiKey);
  const hasSmtp = Boolean(config.reportEmail && config.smtpUser && config.smtpPass);

  if (!hasResend && !hasSmtp) {
    log(
      "Email report skipped (set REPORT_EMAIL and RESEND_API_KEY via 'carauto setup' to enable).",
    );
    return false;
  }

  const naukriApplied = report.appliedToday.filter((j) => !j.jobId.startsWith("li:"));
  const linkedinApplied = report.appliedToday.filter((j) => j.jobId.startsWith("li:"));
  const totalToday = report.appliedToday.length;

  const pendingVerification = report.allJobsToday.filter(
    (j) => j.status === "verification_pending",
  );
  const skippedExternal = report.allJobsToday.filter((j) => j.status === "skipped_external");
  const skippedQuestionnaire = report.allJobsToday.filter(
    (j) => j.status === "skipped_questionnaire",
  );
  const alreadyApplied = report.allJobsToday.filter((j) => j.status === "already_applied");
  const failed = report.allJobsToday.filter((j) => j.status === "failed");

  const groupedQuestions = groupUnansweredQuestions(skippedQuestionnaire);
  const insights = report.marketInsights;
  const totalSkipped = skippedExternal.length + skippedQuestionnaire.length;
  const isProfileOnly = Boolean(report.profileOnlyMode);

  const subject = isProfileOnly
    ? `carauto Confirmation · Resume & Profile Updated (${report.resumeFilename}) — ${report.date}`
    : totalToday > 0
      ? `carauto Report · ${totalToday} Applied (Naukri: ${naukriApplied.length}, LinkedIn: ${linkedinApplied.length}) — ${report.date}`
      : pendingVerification.length > 0
        ? `carauto Report · ${pendingVerification.length} Pending Verification, ${totalSkipped} Skipped — ${report.date}`
        : `carauto Report · 0 Applied, ${totalSkipped} Skipped — ${report.date}`;

  const actionsListText = (report.performedActions ?? [])
    .map((a, idx) => `${idx + 1}. ${a}`)
    .join("\n");

  const jobListText = isProfileOnly
    ? `Job applications skipped (Resume & Profile Update Only mode).\n\n=== Actions Performed ===\n${actionsListText || "Resume & Naukri profile updated."}`
    : report.appliedToday.length === 0
      ? "No confirmed new applications today."
      : report.appliedToday
          .map(
            (job, idx) =>
              `${idx + 1}. [${job.jobId.startsWith("li:") ? "LinkedIn" : "Naukri"}] ${job.title} @ ${job.company}\n` +
              `   Location: ${job.location || "N/A"} | ATS Score: ${job.score}/100 | Matched: ${job.matchedSkills.join(", ") || "N/A"}\n` +
              `   URL: ${job.url}`,
          )
          .join("\n");

  const textBody = isProfileOnly
    ? [
        `carauto Resume & Profile Update Confirmation (${report.date} · ${report.slot.toUpperCase()})`,
        `Mode               : Resume & Profile Update Only (No job applications)`,
        `Resume             : ${report.resumeFilename} (${report.resumeStatus})`,
        "",
        "=== Actions Performed ===",
        actionsListText || "Resume standardized and Naukri profile updated.",
        report.errors.length > 0 ? `\n=== Warnings ===\n${report.errors.join("\n")}` : "",
      ]
        .filter(Boolean)
        .join("\n")
    : [
        `carauto Daily Report (${report.date} · ${report.slot.toUpperCase()})`,
        `Resume             : ${report.resumeFilename} (${report.resumeStatus})`,
        `Confirmed Applied  : ${totalToday} (Naukri: ${naukriApplied.length}, LinkedIn: ${linkedinApplied.length})`,
        `Pending Check      : ${pendingVerification.length}`,
        `Skipped            : ${totalSkipped} (External: ${skippedExternal.length}, Questionnaire: ${skippedQuestionnaire.length})`,
        `Already Applied    : ${alreadyApplied.length}`,
        `Failed             : ${failed.length}`,
        "",
        "=== Jobs Applied Today ===",
        jobListText,
        groupedQuestions.length > 0
      ? [
          "",
          "=== Top Unanswered Questions (run 'carauto profile answer' to fix) ===",
          ...groupedQuestions
            .slice(0, 8)
            .map((q, i) => `${i + 1}. ${q.question} (asked ${q.count}x)`),
        ].join("\n")
      : "",
    report.errors.length > 0
      ? `\nWarnings:\n- ${report.errors.map(summarizeWarning).join("\n- ")}`
      : "",
    "",
    "---",
    "carauto — your career. on autopilot.",
    "Created by Sanjeev Kumar Singh · https://github.com/sanjiivsingh/naukri-career-automation",
  ]
    .filter(Boolean)
    .join("\n");

  const jobRowsHtml =
    report.appliedToday.length === 0
      ? `<p style="margin:0;color:#64748b;font-size:14px;">No confirmed new applications were recorded for this run.</p>`
      : `<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead>
            <tr style="border-bottom:2px solid #e2e8f0;color:#475569;text-transform:uppercase;font-size:11px;letter-spacing:0.04em;">
              <th align="left" style="padding:10px 8px;">Platform</th>
              <th align="left" style="padding:10px 8px;">Role &amp; Company</th>
              <th align="left" style="padding:10px 8px;">ATS</th>
              <th align="left" style="padding:10px 8px;">Matched Skills</th>
            </tr>
          </thead>
          <tbody>
            ${report.appliedToday
              .slice(0, 40)
              .map(
                (job) => `
                  <tr style="border-bottom:1px solid #f1f5f9;">
                    <td style="padding:10px 8px;vertical-align:top;color:#334155;font-weight:600;">
                      ${job.jobId.startsWith("li:") ? "LinkedIn" : "Naukri"}
                    </td>
                    <td style="padding:10px 8px;vertical-align:top;">
                      <a href="${escapeHtml(job.url)}" style="color:#2563eb;text-decoration:none;font-weight:600;">${escapeHtml(job.title)}</a>
                      <div style="color:#64748b;font-size:12px;margin-top:2px;">${escapeHtml(job.company)} &middot; ${escapeHtml(job.location || "Remote/India")}</div>
                    </td>
                    <td style="padding:10px 8px;vertical-align:top;">
                      <span style="${scoreBadgeStyle(job.score)}padding:3px 8px;border-radius:999px;font-weight:700;font-size:12px;display:inline-block;">${job.score}</span>
                    </td>
                    <td style="padding:10px 8px;vertical-align:top;color:#475569;font-size:12px;">
                      ${escapeHtml(job.matchedSkills.slice(0, 5).join(", ") || "—")}
                    </td>
                  </tr>`,
              )
              .join("")}
          </tbody>
        </table>`;

  const pendingHtml =
    pendingVerification.length === 0
      ? ""
      : `<div style="margin-top:20px;padding:14px 16px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;">
          <div style="font-size:13px;font-weight:700;color:#92400e;margin-bottom:6px;">
            Pending Verification (${pendingVerification.length} submitted via HTTP 200; UI badge unconfirmed)
          </div>
          <div style="font-size:12px;color:#78350f;line-height:1.6;">
            ${pendingVerification
              .slice(0, 8)
              .map((j) => `&bull; <a href="${escapeHtml(j.url)}" style="color:#92400e;text-decoration:underline;">${escapeHtml(j.title)}</a> @ ${escapeHtml(j.company)}`)
              .join("<br/>")}
            ${pendingVerification.length > 8 ? `<br/>&hellip;and ${pendingVerification.length - 8} more.` : ""}
          </div>
        </div>`;

  const unansweredHtml =
    groupedQuestions.length === 0
      ? ""
      : `<div style="margin-top:22px;padding:16px 18px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
          <div style="font-size:14px;font-weight:700;color:#0f172a;margin-bottom:8px;">
            Unanswered Questions (${groupedQuestions.length} unique &middot; ${skippedQuestionnaire.length} skipped jobs)
          </div>
          <table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:13px;">
            ${groupedQuestions
              .slice(0, 6)
              .map(
                (q) => `
                  <tr>
                    <td style="padding:5px 0;color:#334155;">&bull; ${escapeHtml(q.question)}</td>
                    <td align="right" style="padding:5px 0;color:#64748b;font-size:12px;white-space:nowrap;">${q.count}x</td>
                  </tr>`,
              )
              .join("")}
          </table>
          <div style="margin-top:10px;padding-top:10px;border-top:1px solid #e2e8f0;font-size:12px;color:#475569;">
            Fix all of these in 30 seconds: run <code style="background:#e2e8f0;padding:2px 6px;border-radius:4px;color:#0f172a;">carauto profile answer</code> (or <code style="background:#e2e8f0;padding:2px 6px;border-radius:4px;color:#0f172a;">carauto profile edit</code> for CTC).
          </div>
        </div>`;

  const trendsHtml =
    !insights || insights.totalJobsAnalyzed === 0
      ? ""
      : `<div style="margin-top:22px;padding:16px 18px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;">
          <div style="font-size:14px;font-weight:700;color:#0c4a6e;margin-bottom:8px;">
            Market Pulse (${insights.totalJobsAnalyzed} jobs analyzed)
          </div>
          <div style="margin-bottom:8px;">
            ${insights.topMarketSkills
              .slice(0, 8)
              .map((s) => `<span style="display:inline-block;background:#e0f2fe;color:#0369a1;padding:3px 8px;border-radius:999px;font-size:12px;font-weight:600;margin:2px 4px 2px 0;">${escapeHtml(s.skill)} &middot; ${s.percent}%</span>`)
              .join("")}
          </div>
          ${
            insights.missingKeywords.length > 0
              ? `<div style="font-size:12px;color:#92400e;margin-top:6px;">
                  <strong>Missing from resume:</strong> ${insights.missingKeywords.slice(0, 6).map((m) => `${escapeHtml(m.skill)} (${m.percent}%)`).join(", ")}
                </div>`
              : `<div style="font-size:12px;color:#065f46;margin-top:6px;"><strong>Great coverage:</strong> Your resume covers today's top market keywords.</div>`
          }
        </div>`;

  const htmlBody = `
    <div style="background:#f1f5f9;padding:24px 12px;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
      <div style="max-width:680px;margin:0 auto;background:#ffffff;border-radius:12px;border:1px solid #e2e8f0;overflow:hidden;">
        <!-- Header -->
        <div style="background:#0f172a;padding:22px 24px;color:#ffffff;">
          <table cellpadding="0" cellspacing="0" style="width:100%;">
            <tr>
              <td style="width:48px;vertical-align:middle;padding-right:14px;">
                <img src="${LOGO_URL}" alt="carauto" width="42" height="42" style="width:42px;height:42px;border-radius:10px;display:block;object-fit:cover;" />
              </td>
              <td style="vertical-align:middle;">
                <div style="font-size:20px;font-weight:800;letter-spacing:-0.02em;color:#ffffff;">carauto</div>
                <div style="font-size:12px;color:#94a3b8;margin-top:2px;">your career. on autopilot. &bull; ${escapeHtml(report.date)} (${report.slot.toUpperCase()})</div>
              </td>
              <td align="right" style="vertical-align:middle;">
                <span style="display:inline-block;background:#1e293b;border:1px solid #334155;color:#e2e8f0;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:600;">
                  ${escapeHtml(report.resumeStatus)}
                </span>
              </td>
            </tr>
          </table>
        </div>

        <div style="padding:22px 24px;">
          <!-- Active Resume -->
          <div style="font-size:12px;color:#64748b;margin-bottom:16px;">
            Active Resume: <strong style="color:#0f172a;">${escapeHtml(report.resumeFilename)}</strong>
          </div>

          <!-- KPI Cards -->
          <table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;border-spacing:8px 0;margin:0 -8px 22px;">
            <tr>
              <td style="width:25%;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:12px;text-align:center;">
                <div style="font-size:22px;font-weight:800;color:#15803d;">${totalToday}</div>
                <div style="font-size:11px;color:#166534;font-weight:600;margin-top:2px;">APPLIED</div>
              </td>
              <td style="width:25%;background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:12px;text-align:center;">
                <div style="font-size:15px;font-weight:800;color:#1d4ed8;">${naukriApplied.length} / ${linkedinApplied.length}</div>
                <div style="font-size:11px;color:#1e40af;font-weight:600;margin-top:4px;">NAUKRI / LI</div>
              </td>
              <td style="width:25%;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:12px;text-align:center;">
                <div style="font-size:22px;font-weight:800;color:#b45309;">${pendingVerification.length}</div>
                <div style="font-size:11px;color:#92400e;font-weight:600;margin-top:2px;">PENDING</div>
              </td>
              <td style="width:25%;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;text-align:center;">
                <div style="font-size:22px;font-weight:800;color:#475569;">${totalSkipped}</div>
                <div style="font-size:11px;color:#64748b;font-weight:600;margin-top:2px;">SKIPPED</div>
              </td>
            </tr>
          </table>

          <!-- Applied Jobs -->
          <div style="font-size:15px;font-weight:700;color:#0f172a;margin-bottom:10px;">
            Jobs Applied Today
          </div>
          ${jobRowsHtml}
          ${pendingHtml}
          ${unansweredHtml}
          ${trendsHtml}

          ${
            report.errors.length > 0
              ? `<div style="margin-top:18px;padding:12px 14px;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;font-size:12px;color:#991b1b;">
                  <strong>Run Warnings:</strong><br/>${report.errors.map((e) => `&bull; ${escapeHtml(summarizeWarning(e))}`).join("<br/>")}
                </div>`
              : ""
          }
        </div>

        <!-- Creator Signature -->
        <div style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 24px;">
          <table cellpadding="0" cellspacing="0" style="width:100%;">
            <tr>
              <td style="width:48px;vertical-align:middle;padding-right:12px;">
                <img src="https://github.com/sanjiivsingh.png?size=96" alt="Sanjeev Kumar Singh" width="40" height="40" style="width:40px;height:40px;border-radius:50%;border:2px solid #0f172a;display:block;object-fit:cover;" />
              </td>
              <td style="vertical-align:middle;">
                <div style="font-size:14px;font-weight:700;color:#0f172a;">Sanjeev Kumar Singh</div>
                <div style="font-size:11px;color:#64748b;">Cloud &amp; DevSecOps Engineer &bull; Creator of carauto</div>
              </td>
              <td align="right" style="vertical-align:middle;white-space:nowrap;">
                <a href="https://github.com/sanjiivsingh" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;padding:5px 10px;border-radius:6px;font-size:11px;font-weight:600;margin-right:4px;">GitHub</a>
                <a href="https://www.linkedin.com/in/sanjiivsingh/" style="display:inline-block;background:#0a66c2;color:#ffffff;text-decoration:none;padding:5px 10px;border-radius:6px;font-size:11px;font-weight:600;margin-right:4px;">LinkedIn</a>
                <a href="https://github.com/sanjiivsingh/naukri-career-automation" style="display:inline-block;background:#ffffff;color:#0f172a;text-decoration:none;padding:5px 10px;border-radius:6px;font-size:11px;font-weight:600;border:1px solid #cbd5e1;">&#9733; Star</a>
              </td>
            </tr>
          </table>
        </div>
      </div>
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
    const msg = error instanceof Error ? error.message : String(error);
    logWarn(`Failed to send email report: ${msg}`);
    return false;
  }
}
