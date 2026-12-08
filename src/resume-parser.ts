import { readFile } from "node:fs/promises";
import { extractText } from "unpdf";

export interface ResumeProfile {
  rawText: string;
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

export function extractProfileFromText(rawText: string): ResumeProfile {
  const normalized = rawText.toLowerCase();

  const skills = KNOWN_SKILLS.filter((skill) => {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
    return regex.test(normalized);
  });

  const roleTerms = ROLE_PATTERNS.filter((entry) => entry.regex.test(rawText)).map(
    (entry) => entry.term,
  );

  return {
    rawText,
    skills: Array.from(new Set(skills)),
    roleTerms: Array.from(new Set(roleTerms)),
  };
}

export async function parseResumePdf(resumePath: string): Promise<ResumeProfile> {
  const buffer = await readFile(resumePath);
  const result = await extractText(new Uint8Array(buffer), { mergePages: true });
  const text = Array.isArray(result.text) ? result.text.join("\n") : result.text;
  return extractProfileFromText(text ?? "");
}
