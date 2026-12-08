import { readFile } from "node:fs/promises";
import { extractText } from "unpdf";

export interface ResumeProfile {
  rawText: string;
  firstName: string;
  lastName: string;
  targetRole: string;
  skills: string[];
  roleTerms: string[];
}

export const KNOWN_SKILLS = [
  "azure",
  "aws",
  "gcp",
  "terraform",
  "devsecops",
  "devops",
  "kubernetes",
  "aks",
  "eks",
  "docker",
  "docker compose",
  "helm",
  "acr",
  "github actions",
  "azure devops",
  "ci/cd",
  "cicd",
  "jenkins",
  "gitlab",
  "checkov",
  "tfsec",
  "tflint",
  "trivy",
  "gitleaks",
  "trufflehog",
  "sonarqube",
  "rbac",
  "key vault",
  "vnet",
  "nsg",
  "application gateway",
  "load balancer",
  "bastion",
  "nat gateway",
  "postgresql",
  "azure sql",
  "linux",
  "bash",
  "python",
  "yaml",
  "git",
  "ansible",
  "prometheus",
  "grafana",
  "sast",
  "dast",
  "iac",
  "cloud security",
  "cloudflare",
];

const ROLE_PATTERNS: Array<{ term: string; regex: RegExp }> = [
  { term: "devsecops", regex: /\bdevsecops\b/i },
  { term: "devops", regex: /\bdevops\b/i },
  { term: "cloud engineer", regex: /\bcloud\s+(?:&|and)?\s*(?:devsecops\s+)?engineer\b/i },
  { term: "platform engineer", regex: /\bplatform\s+engineer\b/i },
  { term: "site reliability", regex: /\b(?:sre|site\s+reliability)\b/i },
  { term: "infrastructure", regex: /\binfrastructure\b/i },
  { term: "cloud security", regex: /\bcloud\s+security\b/i },
];

function toTitleWord(word: string): string {
  const clean = word.replace(/[^a-zA-Z0-9]/g, "");
  if (!clean) return "";
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

export function extractNameAndRole(
  rawText: string,
  roleTerms: string[],
  fallbackRole = "DevOps",
): { firstName: string; lastName: string; targetRole: string } {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 12);

  let firstName = "Candidate";
  let lastName = "Resume";

  // Try leading text before role/separator (handles both newline and single-line PDF extraction)
  const headerChunk = rawText
    .slice(0, 200)
    .split(/\r?\n|\||@|\b(?:Cloud|DevSecOps|DevOps|Platform|Site|SRE|Software|Senior|Lead|Principal|Full|Backend|Frontend|Data|Engineer|Architect|Consultant)\b/i)[0]
    ?.replace(/\s+/g, " ")
    .trim();

  if (
    headerChunk &&
    !/^(resume|curriculum vitae|cv|profile|summary)$/i.test(headerChunk)
  ) {
    const headerWords = headerChunk
      .split(/\s+/)
      .map(toTitleWord)
      .filter((w) => /^[A-Za-z]+$/.test(w));
    if (headerWords.length >= 2 && headerWords.length <= 4) {
      firstName = headerWords[0];
      lastName = headerWords[headerWords.length - 1];
    }
  }

  if (firstName === "Candidate") {
    for (const line of lines) {
      if (
        /@|https?:\/\/|linkedin\.com|github\.com|\+?\d[\d\s-]{6,}|^(resume|curriculum vitae|cv|profile|summary)$/i.test(
          line,
        )
      ) {
        continue;
      }
      const words = line.split(/\s+/).map(toTitleWord).filter(Boolean);
      if (words.length >= 2 && words.length <= 4 && words.every((w) => /^[A-Za-z]+$/.test(w))) {
        firstName = words[0];
        lastName = words[words.length - 1];
        break;
      }
    }
  }

  let rawRole = roleTerms[0] || fallbackRole;
  for (const line of lines.slice(1, 6)) {
    if (
      /\b(devsecops|devops|cloud\s*(?:&|and)?\s*devsecops|cloud\s+engineer|platform\s+engineer|site\s+reliability|sre|software\s+engineer|full\s*stack|backend|frontend|data\s+engineer)\b/i.test(
        line,
      )
    ) {
      if (/\bdevsecops\b/i.test(line)) rawRole = "DevSecOps";
      else if (/\bdevops\b/i.test(line)) rawRole = "DevOps";
      else if (/\bplatform\s+engineer\b/i.test(line)) rawRole = "Platform_Engineer";
      else if (/\bcloud\s+engineer\b/i.test(line)) rawRole = "Cloud_Engineer";
      else if (/\bsre|site\s+reliability\b/i.test(line)) rawRole = "SRE";
      break;
    }
  }

  const formattedRole = rawRole
    .trim()
    .split(/[\s_/]+/)
    .map(toTitleWord)
    .filter(Boolean)
    .join("_");

  const targetRole =
    /^devsecops$/i.test(formattedRole)
      ? "DevSecOps"
      : /^devops$/i.test(formattedRole)
        ? "DevOps"
        : /^sre$/i.test(formattedRole)
          ? "SRE"
          : formattedRole || "DevOps";

  return { firstName, lastName, targetRole };
}

export function extractProfileFromText(
  rawText: string,
  fallbackRole = "DevOps",
): ResumeProfile {
  const normalized = rawText.toLowerCase();

  const skills = KNOWN_SKILLS.filter((skill) => {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
    return regex.test(normalized);
  });

  const roleTerms = ROLE_PATTERNS.filter((entry) => entry.regex.test(rawText)).map(
    (entry) => entry.term,
  );

  const { firstName, lastName, targetRole } = extractNameAndRole(
    rawText,
    roleTerms,
    fallbackRole,
  );

  return {
    rawText,
    firstName,
    lastName,
    targetRole,
    skills: Array.from(new Set(skills)),
    roleTerms: Array.from(new Set(roleTerms)),
  };
}

export async function parseResumePdf(
  resumePath: string,
  fallbackRole = "DevOps",
): Promise<ResumeProfile> {
  const buffer = await readFile(resumePath);
  const result = await extractText(new Uint8Array(buffer), { mergePages: true });
  const text = Array.isArray(result.text) ? result.text.join("\n") : result.text;
  return extractProfileFromText(text ?? "", fallbackRole);
}
