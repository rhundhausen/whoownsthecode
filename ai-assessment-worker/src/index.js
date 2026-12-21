const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function cleanDisplayName(name) {
  return String(name || "")
    .replace(/[\r\n]/g, " ")
    .replace(/[<>]/g, "")
    .replace(/"/g, "'")
    .trim();
}

function escapeHtml(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function asList(value) {
  if (value == null) return "";
  return Array.isArray(value)
    ? [...new Set(value.map(v => String(v).trim()).filter(Boolean))].join(", ")
    : String(value).trim();
}

function asArray(value) {
  if (value == null) return [];
  return Array.isArray(value)
    ? [...new Set(value.map(v => String(v).trim()).filter(Boolean))]
    : [String(value).trim()].filter(Boolean);
}

function orDash(value) {
  const v = asList(value);
  return v ? v : "—";
}

/** Normalize various yes/no shapes to boolean true */
function isYes(v) {
  if (v == null) return false;
  if (typeof v === "boolean") return v;
  const s = String(v).trim().toLowerCase();
  return s === "yes" || s === "y" || s === "true" || s === "on" || s === "1";
}

/** Mirror of isYes: true only for an explicit "no" shape */
function isNo(v) {
  if (v == null) return false;
  if (typeof v === "boolean") return !v;
  const s = String(v).trim().toLowerCase();
  return s === "no" || s === "n" || s === "false" || s === "off" || s === "0";
}

/** Lowercased single string from a possibly-array form value */
function normVal(v) {
  if (v == null) return "";
  const raw = Array.isArray(v) ? v[0] : v;
  return String(raw ?? "").trim().toLowerCase();
}

/** Count selected tools in Q1 (ignore "other" free text for safety) */
function countSelectedTools(form) {
  return asArray(form.ai_tools).length;
}

/** Did the usage question include code-like usage? (matches the form's checkbox values) */
function hasCodeLikeUsage(form) {
  const usage = asArray(form.ai_usage).map(s => s.toLowerCase());
  return ["code", "agentic", "refactoring"].some(v => usage.includes(v));
}

// Server-side copy of PERSONA_EXCLUDED in content/assessment.md. Exclusions
// are resolved here from persona_primary rather than taken from a client-posted
// key list, so a request cannot exclude arbitrary questions. The persona itself
// is still self-declared (posting "Acquirer" hides the build-process questions
// for anyone), so this narrows the hole rather than closing it. Keep this map
// in sync with the markdown: e2e/tests/key-sync.spec.js diffs the two.
const PERSONA_EXCLUDED = {
  "Acquirer": [
    "ai_tools", "ai_tool_tier", "ai_usage", "ai_code_share", "prompting_policy",
    "content_policy", "code_reviewed", "code_labeled", "mentioned_in_commits",
    "mentioned_in_docs", "ai_in_production", "ai_restricted", "store_prompts",
    "reviewed_ai_licenses", "ai_training", "assert_code_ownership",
  ],
  "Civic Coder": ["assert_code_ownership"],
  "Giver": ["assert_code_ownership"],
};

/** Keys hidden for the identified persona; excluded from scoring and the
 * emailed survey detail. Resolved server-side from persona_primary. An
 * unknown or missing persona excludes nothing. */
function getExcluded(form) {
  const persona = form.persona_primary ? String(form.persona_primary).trim() : "";
  // hasOwn, not a bare lookup: "constructor" or "__proto__" would otherwise
  // resolve to a non-iterable inherited value and throw.
  const keys = Object.hasOwn(PERSONA_EXCLUDED, persona) ? PERSONA_EXCLUDED[persona] : [];
  return new Set(keys);
}

// Record-keeping questions that substantiate an ownership assertion.
const AUTHORSHIP_RECORD_KEYS = ["mentioned_in_commits", "mentioned_in_docs", "store_prompts", "code_labeled"];

/** Compute inbound and outbound risk (each 0-100) + band/color per axis */
function computeRiskAssessment(form) {
  // weight = points that a risky answer adds on that question's axis.
  // riskWhen "no": good-practice questions where the safe answer is "Yes".
  // riskWhen "yes": questions where the safe answer is "No" (inverted).
  // graded: Always/Sometimes/Never questions; Sometimes scores half weight.
  // ownership: the assertion question; see riskFraction for its rule.
  //
  // Answer scoring rule (consistent in both directions): only the safe answer
  // scores zero. "Don't know" and unanswered both score full risk, because not
  // knowing your posture IS the risk, and because scoring blanks as safe would
  // reward skipping questions.
  //
  // axis: which of the two risk directions the question speaks to.
  //   inbound  = what the AI put into your build (infringing/copyleft
  //              fragments, retrieved code) and whether you catch and trace it:
  //              what you ask for, who reviews it, where it is allowed, and
  //              whether AI-written code is marked so it can be found later.
  //   outbound = what you ship: whether you can own, license, warrant, and
  //              sell it. The authorship record (commits, docs, prompts), the
  //              tool terms you accepted, your contracts, and your policies
  //              all go here because they are what you would produce to prove
  //              human authorship and clean title.
  const SCORED = [
    // Outbound: ownership, title, authorship record, what reaches customers.
    { key: "assert_code_ownership", weight: 10, ownership: true, axis: "outbound" },
    { key: "content_policy",        weight: 10, riskWhen: "no",  axis: "outbound" },
    { key: "awareness",             weight: 10, riskWhen: "no",  axis: "outbound" },
    { key: "contracts_address_ai",  weight: 10, riskWhen: "no",  axis: "outbound" },
    { key: "ai_training",           weight: 10, riskWhen: "no",  axis: "outbound" },
    { key: "reviewed_ai_licenses",  weight: 10, riskWhen: "no",  axis: "outbound" }, // indemnity and training-on-your-code terms are a title question
    { key: "mentioned_in_commits",  weight: 5,  riskWhen: "no",  axis: "outbound" },
    { key: "mentioned_in_docs",     weight: 5,  riskWhen: "no",  axis: "outbound" },
    { key: "store_prompts",         weight: 5,  riskWhen: "no",  axis: "outbound" }, // prompts are the record of human direction
    { key: "ai_in_production",      weight: 10, riskWhen: "yes", axis: "outbound" }, // UNREVIEWED AI code reaching production is the risk
    { key: "vendor_ai_use",         weight: 5,  riskWhen: "yes", axis: "outbound" }, // third-party AI use is the exposure; "Don't know" is too
    // Inbound: vetting and tracing what the model put into the codebase.
    { key: "prompting_policy",      weight: 10, riskWhen: "no",  axis: "inbound" },
    { key: "code_reviewed",         weight: 10, riskWhen: "no",  axis: "inbound", graded: true },
    { key: "ai_restricted",         weight: 10, riskWhen: "no",  axis: "inbound" },
    { key: "code_labeled",          weight: 5,  riskWhen: "no",  axis: "inbound", graded: true },
  ];

  const excluded = getExcluded(form);

  // How many authorship-record questions (that this persona was shown) have a
  // safe answer. Used to decide whether an ownership assertion is substantiated.
  function authorshipRecordCount() {
    let n = 0;
    for (const key of AUTHORSHIP_RECORD_KEYS) {
      if (excluded.has(key)) continue;
      const s = normVal(form[key]);
      if (key === "code_labeled" ? s === "always" : isYes(s)) n += 1;
    }
    return n;
  }

  // Fraction of the question's weight that counts as risk for the given answer.
  function riskFraction(q, value) {
    const s = normVal(value);
    if (q.ownership) {
      // "Yes" is safe only when backed by a record. An unsubstantiated
      // assertion is a warranty the company cannot support, so it scores
      // full risk. "No" is an honest answer and scores half. "Don't know"
      // and unanswered score full risk as everywhere else.
      if (isYes(s)) return authorshipRecordCount() >= 2 ? 0 : 1;
      if (isNo(s)) return 0.5;
      return 1;
    }
    if (q.graded) {
      if (s === "always") return 0;
      if (s === "sometimes") return 0.5;
      return 1; // "never", "don't know", unanswered
    }
    if (q.riskWhen === "yes") {
      return isNo(s) ? 0 : 1; // "yes", "don't know", unanswered all risky
    }
    return isYes(s) ? 0 : 1; // "no", "don't know", unanswered all risky
  }

  const axes = {
    inbound:  { possible: 0, risky: 0, flagged: 0 },
    outbound: { possible: 0, risky: 0, flagged: 0 },
  };

  for (const q of SCORED) {
    if (excluded.has(q.key)) continue;
    const ax = axes[q.axis];
    ax.possible += q.weight;
    const frac = riskFraction(q, form[q.key]);
    if (frac > 0) { ax.risky += q.weight * frac; ax.flagged += 1; }
  }

  // Context multiplier: tool sprawl, code-like usage, unindemnified tool
  // accounts, and how much of the codebase is AI-generated.
  let multiplier = 1.0;
  const toolsCount = countSelectedTools(form);
  if (toolsCount > 5) multiplier += 0.05;
  if (hasCodeLikeUsage(form)) multiplier += 0.05;
  const tier = normVal(form.ai_tool_tier);
  if (tier === "individual" || tier.startsWith("don")) multiplier += 0.05;
  const share = normVal(form.ai_code_share);
  if (share.startsWith("over")) multiplier += 0.10;
  else if (share.startsWith("don")) multiplier += 0.05;
  if (multiplier > 1.25) multiplier = 1.25;

  // Same normalization as riskFraction so the score and the email note agree.
  const ownershipAsserted = !excluded.has("assert_code_ownership") && isYes(normVal(form.assert_code_ownership));
  const ownershipSubstantiated = ownershipAsserted && authorshipRecordCount() >= 2;

  function band(score) {
    if (score >= 81) return { level: "Critical", color: "#dc2626" };
    if (score >= 51) return { level: "High",     color: "#ea580c" };
    if (score >= 21) return { level: "Moderate", color: "#ca8a04" };
    return { level: "Low", color: "#16a34a" };
  }

  // Normalize each axis to 0-100 over the questions actually shown, so the two
  // scores are comparable and persona exclusions do not skew the scale.
  function finalize(ax) {
    let score = ax.possible > 0 ? Math.round((ax.risky / ax.possible) * 100 * multiplier) : 0;
    if (score > 100) score = 100;
    return { score, ...band(score), flagged: ax.flagged, possible: ax.possible, risky: ax.risky };
  }

  return {
    inbound: finalize(axes.inbound),
    outbound: finalize(axes.outbound),
    multiplier,
    toolsCount,
    ownershipAsserted,
    ownershipSubstantiated,
  };
}

// Keys must match the assistance checkbox values in content/assessment.md
const ASSISTANCE_VALUE_TO_LABEL = {
  assistance_ip_patents: "IP & Patents",
  assistance_risk: "AI Risk Assessment",
  assistance_audit: "Development Audits",
  assistance_best_practices: "Best Practices & Policies",
  assistance_governance: "Governance & Agreements",
  assistance_due_diligence: "M&A Due Diligence",
  assistance_training: "Training & Education",
  assistance_other: "Other",
};

function mapAssistanceValuesToLabels(values) {
  const arr = asArray(values);
  if (!arr.length) return "No assistance selected";
  return arr.map(v => ASSISTANCE_VALUE_TO_LABEL[v] || v).join(", ");
}

// Numbering and labels mirror content/assessment.md exactly (Q1-Q20).
const QUESTIONS = [
  { num: 1,  key: "ai_tools", label: "Which AI tools are you using?" },
  { num: 2,  key: "ai_tool_tier", label: "Under what kind of agreements are these tools used?" },
  { num: 3,  key: "ai_usage", label: "How are you using AI?" },
  { num: 4,  key: "ai_code_share", label: "Share of codebase AI-generated or AI-assisted?" },
  { num: 5,  key: "prompting_policy", label: "Policy for AI prompting?" },
  { num: 6,  key: "content_policy", label: "Policy for AI content use?" },
  { num: 7,  key: "code_reviewed", label: "AI code reviewed by a person before merge?" },
  { num: 8,  key: "code_labeled", label: "Label/comment AI-generated code?" },
  { num: 9,  key: "mentioned_in_commits", label: "Mention AI code in commits?" },
  { num: 10, key: "mentioned_in_docs", label: "Mention AI code in documentation?" },
  { num: 11, key: "ai_in_production", label: "AI code reaches production without human review?" },
  { num: 12, key: "ai_restricted", label: "Restrict AI code in certain systems?" },
  { num: 13, key: "store_prompts", label: "Store AI prompts in version control?" },
  { num: 14, key: "reviewed_ai_licenses", label: "Reviewed license terms for AI coding tools?" },
  { num: 15, key: "ai_training", label: "Developers trained on responsible AI?" },
  { num: 16, key: "vendor_ai_use", label: "Contractors/vendors use AI on codebase?" },
  { num: 17, key: "contracts_address_ai", label: "Agreements address AI use and IP ownership?" },
  { num: 18, key: "awareness", label: "Aware of risks of using AI-generated code?" },
  { num: 19, key: "assert_code_ownership", label: "Do you assert that you own the code?" },
  { num: 20, key: "assistance", label: "What kind of assistance are you looking for?" },
];

// Persona profile is computed client-side (see content/assessment.md) and
// posted in hidden fields. The worker only renders it. persona_result is a JSON
// string: { primary:{name,inbound,outbound}, stacked:[{name,inbound,outbound,mitigating}], criticalOutboundCount }.
function parsePersonaResult(form) {
  if (!form.persona_result) return null;
  try {
    const r = JSON.parse(form.persona_result);
    if (!(r && r.primary && r.primary.name)) return null;
    // Normalize the untrusted shape: only named stacked entries, and a finite
    // non-negative integer count (it is interpolated into the HTML unescaped).
    r.stacked = Array.isArray(r.stacked) ? r.stacked.filter(s => s && typeof s === "object" && s.name) : [];
    const n = Number(r.criticalOutboundCount);
    r.criticalOutboundCount = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    return r;
  } catch (_) {
    return null;
  }
}

function buildPersonaLines(form) {
  const primaryName = form.persona_primary ? String(form.persona_primary).trim() : "";
  if (!primaryName) return [];
  const r = parsePersonaResult(form);
  const lines = ["Persona Profile"];
  if (form.persona_path) lines.push(`Path: ${String(form.persona_path).trim()}`);
  if (r) {
    lines.push(`Primary: ${r.primary.name}`);
    if (Array.isArray(r.stacked) && r.stacked.length) {
      lines.push("Also flagged:");
      for (const s of r.stacked) {
        const tag = s.mitigating ? " [mitigating]" : "";
        lines.push(`  - ${s.name}${tag}`);
      }
    }
    if (r.criticalOutboundCount >= 2) {
      lines.push(`>> ${r.criticalOutboundCount} critical-outbound triggers on one codebase.`);
    }
  } else {
    lines.push(`Primary: ${primaryName}`);
    if (form.persona_stacked) lines.push(`Also flagged: ${String(form.persona_stacked).trim()}`);
  }
  lines.push("");
  return lines;
}

function buildPersonaHTML(form) {
  const primaryName = form.persona_primary ? String(form.persona_primary).trim() : "";
  if (!primaryName) return "";
  const r = parsePersonaResult(form);

  let inner = "";
  if (r) {
    inner += `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;margin-bottom:6px;"><strong>Primary:</strong> ${escapeHtml(r.primary.name)}</div>`;
    if (Array.isArray(r.stacked) && r.stacked.length) {
      inner += `<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:600;margin:6px 0 2px;">Also flagged on this codebase:</div>`;
      for (const s of r.stacked) {
        const tag = s.mitigating ? ` <em style="color:#166534;">(mitigating)</em>` : "";
        inner += `<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;margin:2px 0;">${escapeHtml(s.name)}${tag}</div>`;
      }
    }
    if (r.criticalOutboundCount >= 2) {
      inner += `<div style="margin-top:8px;padding:6px 10px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:700;border-radius:4px;">${r.criticalOutboundCount} critical-outbound triggers on one codebase.</div>`;
    }
  } else {
    inner += `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;"><strong>Primary:</strong> ${escapeHtml(primaryName)}</div>`;
    if (form.persona_stacked) inner += `<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;">Also flagged: ${escapeHtml(String(form.persona_stacked).trim())}</div>`;
  }
  const pathLine = form.persona_path
    ? `<div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#555;margin-top:6px;">Path: ${escapeHtml(String(form.persona_path).trim())}</div>`
    : "";
  return `<h2>Persona Profile</h2><div style="padding:4px 0;">${inner}${pathLine}</div>`;
}

/** Shared per-question detail rows. render(num, label, valueHtmlOrText) */
function buildDetailRows(form, render, escaper) {
  const esc = escaper || (v => v);
  const excluded = getExcluded(form);
  const out = [];
  for (const q of QUESTIONS) {
    if (excluded.has(q.key)) continue;
    if (q.key === "ai_tools") {
      const main = asList(form.ai_tools) || "No AI tools selected";
      const other = asList(form.ai_tools_other);
      const val = other ? `${esc(main)}${main.includes("No AI") ? "" : ", "}Other: ${esc(other)}` : esc(main);
      out.push(render(q.num, q.label, val));
      continue;
    }
    if (q.key === "ai_usage") {
      const main = asList(form.ai_usage) || "No AI practices selected";
      const other = asList(form.ai_usage_other);
      const val = other ? `${esc(main)}${main.includes("No AI") ? "" : ", "}Other: ${esc(other)}` : esc(main);
      out.push(render(q.num, q.label, val));
      continue;
    }
    if (q.key === "assistance") {
      const main = mapAssistanceValuesToLabels(form.assistance);
      const other = asList(form.assistance_other);
      const val = other ? `${esc(main)}${main.includes("No assistance") ? "" : ", "}Other: ${esc(other)}` : esc(main);
      out.push(render(q.num, q.label, val));
      continue;
    }
    out.push(render(q.num, q.label, esc(orDash(form[q.key]))));
  }
  return out;
}

// view: "internal" (to the whoownsthecode inbox, includes submitter details)
// or "user" (the submitter's copy: no Submitted-by block, adds a disclaimer).
function buildAssessmentText(form, view = "internal") {
  const site = "whoownsthecode.com";
  const name = form.name ? String(form.name).trim() : "Anonymous";
  const email = form.email ? String(form.email).trim() : "N/A";
  const company = form.company ? String(form.company).trim() : "";
  const role = form.role ? String(form.role).trim() : "";
  const a = computeRiskAssessment(form);

  const header = view === "internal"
    ? [
        `Form submitted on ${site}`,
        ``,
        `Name: ${name}`,
        `Email: ${email}`,
        ...(company ? [`Company: ${company}`] : []),
        ...(role ? [`Role: ${role}`] : []),
        ``,
      ]
    : [
        `Your AI code risk assessment from ${site}`,
        ``,
        `Hi ${name}, here is the assessment based on your answers.`,
        ``,
      ];

  const lines = [
    ...header,
    "Assessment",
    `Inbound Risk: ${a.inbound.score}/100 (${a.inbound.level}) - what the AI put into your build`,
    `Outbound Risk: ${a.outbound.score}/100 (${a.outbound.level}) - whether you can own, license, and warrant what you ship`,
    `Multiplier: x${a.multiplier.toFixed(2)}  Tools: ${a.toolsCount}`,
    ...(a.ownershipAsserted && !a.ownershipSubstantiated
      ? [`Note: ownership is asserted but the authorship record does not yet support it.`]
      : []),
    ``,
    ...buildPersonaLines(form),
    "Details",
    ``,
    ...buildDetailRows(form, (num, label, val) => `${num}. ${label} ${val}`),
  ];

  if (view === "user") {
    lines.push(``, `This is an educational service and not legal advice.`);
  }
  return lines.join("\n");
}

function buildAssessmentHTML(form, view = "internal") {
  const name = form.name ? escapeHtml(String(form.name).trim()) : "Anonymous";
  const email = form.email ? escapeHtml(String(form.email).trim()) : "N/A";
  const company = form.company ? escapeHtml(String(form.company).trim()) : "";
  const role = form.role ? escapeHtml(String(form.role).trim()) : "";
  const baseCell = "padding:8px 8px;line-height:18px;mso-line-height-rule:exactly;vertical-align:top;border-bottom:1px solid #eee;font-family:Arial,Helvetica,sans-serif;font-size:14px;";
  const numberCell = `${baseCell} width:44px;text-align:right;color:#666;`;
  const questionCell = `${baseCell} font-weight:600;`;
  const answerCell = `${baseCell}`;
  const a = computeRiskAssessment(form);

  const rowQA = (num, label, value) => `
    <tr>
      <td style="${numberCell}">${escapeHtml(String(num))}.</td>
      <td style="${questionCell}">${escapeHtml(label)}</td>
      <td style="${answerCell}">${value}</td>
    </tr>`;

  const rows = buildDetailRows(form, rowQA, escapeHtml);

  const infoLine = (label, value) => `
        <tr>
          <td style="padding:4px 0;vertical-align:middle;
                    font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;
                    color:#111;">
            ${label ? `<strong>${label}:</strong> ` : ""}${value}
          </td>
        </tr>`;

  const submittedBy = view === "internal"
    ? `
    <h2>Submitted by</h2>
    <div style="padding:0 20px;background:#f3f4f6;">
      <table role="presentation" cellpadding="0" cellspacing="0"
            style="width:100%;border-collapse:collapse;">
        ${infoLine("", name || "—")}
        ${infoLine("", email !== "N/A" ? `<a href="mailto:${email}" style="text-decoration:underline;">${email}</a>` : "N/A")}
        ${company ? infoLine("Company", company) : ""}
        ${role ? infoLine("Role", role) : ""}
      </table>
    </div>
`
    : `
    <p style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;">
      Hi ${name}, here is your AI code risk assessment from whoownsthecode.com, based on your answers.
    </p>
`;

  const ownershipNote = a.ownershipAsserted && !a.ownershipSubstantiated
    ? `
    <div style="margin-top:10px;padding:6px 10px;background:#fffbeb;border:1px solid #fde68a;color:#92400e;font-family:Arial,Helvetica,sans-serif;font-size:12px;border-radius:4px;">
      Ownership is asserted, but the authorship record (commits, documentation, prompts, labeling) does not yet support it. An unsupported assertion is scored as risk.
    </div>`
    : "";

  const userFooter = view === "user"
    ? `
    <p style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#555;margin-top:20px;">
      This is an educational service and not legal advice.
      Learn more at <a href="https://whoownsthecode.com/workshops">whoownsthecode.com/workshops</a>.
    </p>`
    : "";

  return `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>WhoOwnsTheCode Assessment</title></head>
  <body>
${submittedBy}
    <h2>Assessment</h2>
    AI Usage Maturity & Risk Posture
    <div style="margin-top:6px;">
      <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
        <tr>
          <td style="padding:0 8px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#555;vertical-align:middle;">Inbound risk</td>
          <td style="padding-bottom:6px;">
            <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;"><tr>
              <td align="center" style="background:${a.inbound.color};color:#fff;font-family:Arial,Helvetica,sans-serif;font-size:12px;font-weight:700;text-transform:uppercase;padding:6px 14px;border:1px solid #00000033;">
                ${a.inbound.level} &nbsp; ${a.inbound.score}/100
              </td>
            </tr></table>
          </td>
        </tr>
        <tr>
          <td style="padding:0 8px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#555;vertical-align:middle;">Outbound risk</td>
          <td>
            <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;"><tr>
              <td align="center" style="background:${a.outbound.color};color:#fff;font-family:Arial,Helvetica,sans-serif;font-size:12px;font-weight:700;text-transform:uppercase;padding:6px 14px;border:1px solid #00000033;">
                ${a.outbound.level} &nbsp; ${a.outbound.score}/100
              </td>
            </tr></table>
          </td>
        </tr>
      </table>
    </div>
${ownershipNote}
    <div style="margin-top:10px;font-size:12px;color:#555;line-height:1.4;">
      <strong>What these two scores mean:</strong><br/>
      &nbsp;&nbsp;• <strong>Inbound risk</strong> is about what the AI put into your build: infringing or copyleft fragments from training data or retrieved code, and whether you catch and trace them.<br/>
      &nbsp;&nbsp;• <strong>Outbound risk</strong> is about what you ship: whether you can actually own, license, warrant, and sell the result, and whether you have the record to prove it.<br/><br/>

      <strong>Your calculation details:</strong><br/>
      &nbsp;&nbsp;• Inbound: <strong>${a.inbound.score}/100</strong> (${a.inbound.flagged} risk-flagged answer${a.inbound.flagged === 1 ? "" : "s"}).<br/>
      &nbsp;&nbsp;• Outbound: <strong>${a.outbound.score}/100</strong> (${a.outbound.flagged} risk-flagged answer${a.outbound.flagged === 1 ? "" : "s"}).<br/>
      &nbsp;&nbsp;• Multiplier: <strong>×${a.multiplier.toFixed(2)}</strong> (from AI tools in use, how AI is applied, account tier, and share of AI code).<br/>
      &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Each axis is scored over only the questions shown for your persona, then normalized to 0-100. Unanswered questions count as risk.<br/><br/>

      <strong>How the bands work:</strong><br/>
      &nbsp;&nbsp;Each risk axis ranges from <strong>0</strong> (lowest risk) to <strong>100</strong> (highest risk).<br/>
      &nbsp;&nbsp;• <span style="color:#16a34a;font-weight:600;">Low</span>: 0-20<br/>
      &nbsp;&nbsp;• <span style="color:#ca8a04;font-weight:600;">Moderate</span>: 21-50<br/>
      &nbsp;&nbsp;• <span style="color:#ea580c;font-weight:600;">High</span>: 51-80<br/>
      &nbsp;&nbsp;• <span style="color:#dc2626;font-weight:600;">Critical</span>: 81-100<br/>
    </div>

    ${buildPersonaHTML(form)}

    <h2>Survey Details</h2>
    <table style="margin-top:20px;width:100%;border-collapse:collapse;">
      <tbody>
        ${rows.join("")}
      </tbody>
    </table>
${userFooter}
  </body>
</html>`;
}

// Contact form (content/contact.md posts form_type "contact"): a plain
// name/email/subject/message message, no scoring.
function buildContactText(c) {
  return [
    "Contact form submitted on whoownsthecode.com",
    "",
    `Name: ${c.name || "—"}`,
    `Email: ${c.email || "—"}`,
    `Subject: ${c.subject || "—"}`,
    "",
    "Message:",
    c.message || "—",
  ].join("\n");
}

function buildContactHTML(c) {
  const cell = "font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;";
  return `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>WhoOwnsTheCode Contact</title></head>
  <body>
    <h2>New contact message</h2>
    <p style="${cell}">
      <strong>Name:</strong> ${escapeHtml(c.name || "—")}<br/>
      <strong>Email:</strong> ${c.email ? `<a href="mailto:${escapeHtml(c.email)}">${escapeHtml(c.email)}</a>` : "—"}<br/>
      <strong>Subject:</strong> ${escapeHtml(c.subject || "—")}
    </p>
    <h3 style="${cell}">Message</h3>
    <p style="${cell}white-space:pre-wrap;">${escapeHtml(c.message || "—")}</p>
  </body>
</html>`;
}

async function sendWithResend(env, payload) {
  const url = "https://api.resend.com/emails";
  if (!env.RESEND_API_KEY) throw new Error("Missing RESEND_API_KEY");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let body = text;
  try { body = JSON.parse(text); } catch (_) {}
  return { ok: res.ok, status: res.status, statusText: res.statusText, body };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
    if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: corsHeaders });
    try {
      const rawBody = await request.text();
      let formData;
      try { formData = JSON.parse(rawBody); }
      catch { return new Response("Invalid JSON payload", { status: 400, headers: corsHeaders }); }

      if (formData.website) return new Response("OK", { status: 200, headers: corsHeaders });

      // Both addresses are Worker secrets. Stop before any external call if one
      // is missing or blank; the log names the secret, the response does not.
      const missingSecrets = ["EMAIL_FROM", "EMAIL_TO"].filter((key) => !env[key]?.trim());
      if (missingSecrets.length) {
        console.error(`Missing or blank Worker secret: ${missingSecrets.join(", ")}`);
        return new Response("Internal Server Error", { status: 500, headers: corsHeaders });
      }

      // Secret-gated test mode: with a valid X-Test-Secret header, skip
      // reCAPTCHA and Resend and return the computed scores plus both rendered
      // emails so automated tests can assert on them. Nothing is sent. Inactive
      // unless the TEST_SECRET secret is set (wrangler secret put TEST_SECRET).
      const testSecret = request.headers.get("X-Test-Secret");
      if (env.TEST_SECRET && testSecret && testSecret === env.TEST_SECRET) {
        const testName = formData.name ? String(formData.name).trim() : "Anonymous";
        const testEmail = formData.email && String(formData.email).trim() ? String(formData.email).trim() : null;
        // Test runs may pass an explicit subject so a batch of emails is easy to
        // scan (e.g. "Test assessment from E2E Host with no policies"). Test-mode
        // only; production always uses the default subjects below.
        const subject = formData.testSubject
          ? cleanDisplayName(formData.testSubject)
          : `New assessment from ${cleanDisplayName(testName)}`;
        const preview = {
          testMode: true,
          assessment: computeRiskAssessment(formData),
          persona: {
            primary: formData.persona_primary || "",
            stacked: formData.persona_stacked || "",
            path: formData.persona_path || "",
          },
          email: {
            subject,
            text: buildAssessmentText(formData, "internal"),
            html: buildAssessmentHTML(formData, "internal"),
          },
          userEmail: {
            subject: "Your AI code risk assessment from whoownsthecode.com",
            text: buildAssessmentText(formData, "user"),
            html: buildAssessmentHTML(formData, "user"),
          },
          sent: null,
        };
        // Opt-in real send, still secret-gated. Delivers the USER variant only
        // to the submitter address (not the production inbox) so automated runs
        // don't pile up test data in the EMAIL_TO inbox and the preview
        // matches what a real submitter would receive.
        if (isYes(formData.testSend) && testEmail) {
          const result = await sendWithResend(env, {
            from: env.EMAIL_FROM,
            to: [testEmail],
            subject,
            text: preview.userEmail.text,
            html: preview.userEmail.html,
            reply_to: testEmail,
          });
          preview.sent = { ok: result.ok, status: result.status, statusText: result.statusText };
        }
        return new Response(JSON.stringify(preview), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const recaptchaToken = formData.recaptchaToken;
      if (!recaptchaToken) return new Response("Missing CAPTCHA token", { status: 400, headers: corsHeaders });

      const clientIP = request.headers.get("CF-Connecting-IP") || "";
      const verifyBody =
        `secret=${encodeURIComponent(env.RECAPTCHA_SECRET)}` +
        `&response=${encodeURIComponent(recaptchaToken)}` +
        `&remoteip=${encodeURIComponent(clientIP)}`;
      const verifyResponse = await fetch("https://www.google.com/recaptcha/api/siteverify", {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: verifyBody,
      });
      const verification = await verifyResponse.json();
      if (!verification.success) return new Response(`CAPTCHA verification failed: ${verification["error-codes"]?.join(", ")}`, { status: 403, headers: corsHeaders });
      if (verification.action !== "submit") return new Response(`Invalid reCAPTCHA action: expected 'submit', got '${verification.action}'`, { status: 403, headers: corsHeaders });
      if (verification.score !== undefined && verification.score < 0.3) return new Response(`CAPTCHA score too low (${verification.score})`, { status: 403, headers: corsHeaders });

      // Contact form: email the message, no scoring or persona logic.
      if (formData.form_type === "contact") {
        const cName = formData.name ? String(formData.name).trim() : "Anonymous";
        const cEmail = formData.email && String(formData.email).trim() ? String(formData.email).trim() : null;
        const cSubject = formData.subject ? String(formData.subject).trim() : "";
        const cMessage = formData.message ? String(formData.message).trim() : "";
        if (!cMessage) return new Response("Message is required", { status: 400, headers: corsHeaders });

        const contact = { name: cName, email: cEmail, subject: cSubject, message: cMessage };
        const contactPayload = {
          from: env.EMAIL_FROM,
          to: [env.EMAIL_TO],
          subject: `[Who Owns The Code] ${cSubject ? `Contact: ${cleanDisplayName(cSubject)}` : `New contact from ${cleanDisplayName(cName)}`}`,
          text: buildContactText(contact),
          html: buildContactHTML(contact),
        };
        if (cEmail) contactPayload.reply_to = cEmail;

        const contactResult = await sendWithResend(env, contactPayload);
        if (!contactResult.ok) {
          const bodyStr = typeof contactResult.body === "string" ? contactResult.body : JSON.stringify(contactResult.body);
          return new Response(`Failed to send email via Resend: ${contactResult.status} ${contactResult.statusText}\n${bodyStr}`, { status: 500, headers: corsHeaders });
        }
        return new Response("Message sent!", { status: 200, headers: corsHeaders });
      }

      // Assessment: the submitter promised their email for the report, so
      // require it rather than sending a broken payload to Resend.
      const name = formData.name ? String(formData.name).trim() : "Anonymous";
      const email = formData.email && String(formData.email).trim() ? String(formData.email).trim() : null;
      if (!email) return new Response("Email is required", { status: 400, headers: corsHeaders });

      // Internal copy: full detail including submitter info.
      const internalResult = await sendWithResend(env, {
        from: env.EMAIL_FROM,
        to: [env.EMAIL_TO],
        subject: `[Who Owns The Code] New assessment from ${cleanDisplayName(name)}`,
        text: buildAssessmentText(formData, "internal"),
        html: buildAssessmentHTML(formData, "internal"),
        reply_to: email,
      });
      if (!internalResult.ok) {
        const bodyStr = typeof internalResult.body === "string" ? internalResult.body : JSON.stringify(internalResult.body);
        return new Response(`Failed to send email via Resend: ${internalResult.status} ${internalResult.statusText}\n${bodyStr}`, { status: 500, headers: corsHeaders });
      }

      // Submitter copy: their report, without the internal Submitted-by block.
      // A failure here doesn't fail the request; the internal copy has their
      // address for manual follow-up. The Resend error is logged so it shows
      // up in Workers observability.
      try {
        const userResult = await sendWithResend(env, {
          from: env.EMAIL_FROM,
          to: [email],
          subject: "Your AI code risk assessment from whoownsthecode.com",
          text: buildAssessmentText(formData, "user"),
          html: buildAssessmentHTML(formData, "user"),
          reply_to: env.EMAIL_TO,
        });
        if (!userResult.ok) {
          const bodyStr = typeof userResult.body === "string" ? userResult.body : JSON.stringify(userResult.body);
          console.error(`Visitor assessment email failed via Resend: ${userResult.status} ${userResult.statusText}\n${bodyStr}`);
        }
      } catch (userErr) {
        console.error("Visitor assessment email threw:", userErr && userErr.stack ? userErr.stack : userErr);
      }

      return new Response("Assessment submitted successfully!", { status: 200, headers: corsHeaders });
    } catch (err) {
      console.error("Worker error:", err && err.stack ? err.stack : err);
      return new Response("Internal Server Error", { status: 500, headers: corsHeaders });
    }
  },
};

// Named exports for unit testing. The Worker runtime only uses the default
// export above; these do not affect deployment.
export { computeRiskAssessment, getExcluded, buildAssessmentText, buildAssessmentHTML, PERSONA_EXCLUDED, QUESTIONS, ASSISTANCE_VALUE_TO_LABEL };