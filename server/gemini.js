import {
  eligibleCountriesFor,
  licensingHints,
  COUNTRIES,
  normalizeCountries,
  countryLabels,
} from './eligibility.js';

const MODEL = () => process.env.GEMINI_MODEL || 'gemini-2.0-flash';

export function geminiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

function jobIdeas(profession, countryIds = []) {
  const p = (profession || '').toLowerCase();
  const places = countryLabels(countryIds).join(', ') || 'Gulf / UK markets';
  if (p === 'doctor') {
    return [
      { role: 'Resident / Medical Officer', scope: `Hospitals and clinics in ${places}` },
      { role: 'Specialist Physician', scope: 'Secondary/tertiary care after classification' },
      { role: 'Occupational Health Doctor', scope: 'Corporate clinics and industrial sites' },
    ];
  }
  if (p === 'pharmacist') {
    return [
      { role: 'Clinical / Hospital Pharmacist', scope: `Inpatient pharmacies in ${places}` },
      { role: 'Community Pharmacist', scope: 'Retail chains and outpatient pharmacies' },
      { role: 'Regulatory / Quality Pharmacist', scope: 'QA, inventory, and compliance teams' },
    ];
  }
  return [
    { role: 'Staff Nurse (Ward / ICU / ER)', scope: `Acute hospitals in ${places}` },
    { role: 'Clinic / Outpatient Nurse', scope: 'Polyclinics and ambulatory care' },
    { role: 'Home Care / Case Management Nurse', scope: 'Home healthcare providers and insurers' },
  ];
}

function languageReq(countryIds) {
  const ids = normalizeCountries(countryIds);
  if (ids.includes('uk')) {
    return 'IELTS Academic / OET as required by the professional regulator (e.g. NMC OET B / IELTS 7.0). Gulf boards typically ask IELTS 6.0–6.5+ or OET Grade B (speaking) with C+ elsewhere.';
  }
  return 'IELTS Academic (often 6.0–6.5+) or OET Grade B (speaking) with C+ elsewhere; employers may ask higher.';
}

function candidateCountryIds(candidate) {
  return normalizeCountries(candidate.target_countries ?? candidate.target_country);
}

/** Deterministic report when Gemini is not configured. */
export function buildFallbackReport(candidate, resumeText = '') {
  const countryIds = candidateCountryIds(candidate);
  const profile = {
    full_name: candidate.name,
    age: candidate.age,
    degree_year: candidate.degree_year,
    target_countries: countryIds,
    target_country: countryIds[0],
    work_experience: candidate.work_experience,
    profession: candidate.profession,
  };
  const eligible = eligibleCountriesFor(profile);
  const labels = countryLabels(countryIds);
  const jobs = jobIdeas(candidate.profession, countryIds);
  const exams = countryIds.map((id) => licensingHints(candidate.profession, id));
  const resumeNote = resumeText
    ? `Resume signals noted: ${resumeText.slice(0, 280)}${resumeText.length > 280 ? '…' : ''}`
    : 'Upload a richer resume later for deeper role matching.';

  return {
    eligible_countries: eligible.map((c) => ({
      country: c.label,
      board: c.board,
      note: c.preferred
        ? 'Selected destination — meets IndusCadre pre-eligibility floors.'
        : 'Also meets IndusCadre pre-eligibility floors for age and experience.',
    })),
    job_opportunities: jobs.map((j) => ({
      ...j,
      match_reason: `Aligned with ${candidate.profession} background for ${labels.join(', ') || 'selected markets'}. ${resumeNote}`,
    })),
    requirements: {
      licensing_exams: [
        ...exams,
        'Primary source verification (e.g. DataFlow / EPIC) where applicable',
      ],
      language: languageReq(countryIds),
      cultural_orientation: 'Destination workplace norms, patient communication, and settling-in briefing recommended before departure.',
      role_prerequisites: [
        `Active professional registration in home country where required for ${candidate.profession}`,
        'Valid passport, good-standing certificate, and attested academic documents',
        `Target destination(s): ${labels.join(', ') || 'not specified'}`,
      ],
    },
    summary: `Based on your profile as a ${candidate.profession} with ${candidate.work_experience} experience targeting ${labels.join(', ') || 'your destinations'}, you clear our initial eligibility screen for ${eligible.length} destination(s). Next: licensing exam prep, language proof, and document attestation.`,
    source: 'rules',
  };
}

function reportToWhatsAppText(report, name) {
  const countries = (report.eligible_countries || [])
    .map((c) => `• ${c.country}${c.board ? ` (${c.board})` : ''}`)
    .join('\n') || '• None matched yet';
  const jobs = (report.job_opportunities || [])
    .map((j) => `• ${j.role} — ${j.scope}`)
    .join('\n');
  const req = report.requirements || {};
  const exams = (req.licensing_exams || []).map((e) => `• ${e}`).join('\n');

  return (
    `IndusCadre Eligibility Report for ${name}\n\n` +
    `${report.summary || ''}\n\n` +
    `Section 1 — Eligible Countries\n${countries}\n\n` +
    `Section 2 — Job Opportunities\n${jobs}\n\n` +
    `Section 3 — Requirements\nLicensing:\n${exams}\n` +
    `Language: ${req.language || ''}\n` +
    `Culture: ${req.cultural_orientation || ''}\n`
  );
}

function reportToHtml(report, name) {
  const countries = (report.eligible_countries || [])
    .map((c) => `<li><strong>${c.country}</strong>${c.board ? ` — ${c.board}` : ''}<br><span style="color:#5c6579">${c.note || ''}</span></li>`)
    .join('');
  const jobs = (report.job_opportunities || [])
    .map((j) => `<li><strong>${j.role}</strong> — ${j.scope}<br><span style="color:#5c6579">${j.match_reason || ''}</span></li>`)
    .join('');
  const req = report.requirements || {};
  const exams = (req.licensing_exams || []).map((e) => `<li>${e}</li>`).join('');
  const prereq = (req.role_prerequisites || []).map((e) => `<li>${e}</li>`).join('');

  return `
  <div style="font-family:Georgia,serif;color:#253150;max-width:640px;line-height:1.55">
    <h1 style="font-size:24px;margin:0 0 8px">Eligibility Report</h1>
    <p style="color:#5c6579;margin:0 0 20px">Prepared for ${name} · IndusCadre</p>
    <p>${report.summary || ''}</p>
    <h2 style="font-size:18px;border-bottom:1px solid #e8e4da;padding-bottom:6px">1. Eligible Countries</h2>
    <ul>${countries || '<li>None matched yet</li>'}</ul>
    <h2 style="font-size:18px;border-bottom:1px solid #e8e4da;padding-bottom:6px">2. Relevant Job Opportunities</h2>
    <ul>${jobs}</ul>
    <h2 style="font-size:18px;border-bottom:1px solid #e8e4da;padding-bottom:6px">3. Professional & Migration Requirements</h2>
    <p><strong>Licensing exams</strong></p><ul>${exams}</ul>
    <p><strong>Language</strong><br>${req.language || ''}</p>
    <p><strong>Cultural orientation</strong><br>${req.cultural_orientation || ''}</p>
    <p><strong>Role prerequisites</strong></p><ul>${prereq}</ul>
  </div>`;
}

async function callGemini(candidate, resumeText) {
  const key = process.env.GEMINI_API_KEY;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL()}:generateContent?key=${key}`;
  const countryIds = candidateCountryIds(candidate);
  const labels = countryLabels(countryIds);

  const prompt = `You are an expert healthcare migration counsellor and job-market analyst for IndusCadre.
Analyse this candidate and return ONLY valid JSON (no markdown) with this exact shape:
{
  "eligible_countries": [{"country":"","board":"","note":""}],
  "job_opportunities": [{"role":"","scope":"","match_reason":"","country":""}],
  "requirements": {
    "licensing_exams": [""],
    "language": "",
    "cultural_orientation": "",
    "role_prerequisites": [""]
  },
  "summary": ""
}

Rules:
- Prioritise the candidate's selected target countries: ${labels.join(', ') || 'none specified'}.
- Also list other realistic eligible countries from: Qatar, UAE, Saudi Arabia, Bahrain, Oman, Kuwait, United Kingdom.
- job_opportunities: invent realistic, role-specific openings matching profession + resume skills (e.g. ICU, oncology, community pharmacy). Include 4–8 roles across the selected countries. Each must have country, role, scope, and match_reason tied to resume content when available.
- Include licensing exams such as NCLEX, DHA/Prometric, PLAB, SNLE, SPLE, OET/IELTS where relevant for EACH selected country.
- Be accurate and professional; do not invent credentials the candidate did not claim.
- Do not consider degree year as a hard eligibility blocker.

Candidate profile:
${JSON.stringify({
  name: candidate.name,
  age: candidate.age,
  degree_year: candidate.degree_year,
  target_countries: countryIds,
  target_country_labels: labels,
  work_experience: candidate.work_experience,
  profession: candidate.profession,
  email: candidate.email,
  phone: candidate.phone,
}, null, 2)}

Resume / marksheet extract (may be empty):
${(resumeText || '').slice(0, 8000)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.35, responseMimeType: 'application/json' },
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error('Gemini error: ' + err);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const parsed = JSON.parse(text);
  // Normalize job lines that include country into scope if needed
  if (Array.isArray(parsed.job_opportunities)) {
    parsed.job_opportunities = parsed.job_opportunities.map((j) => ({
      role: j.role,
      scope: j.country ? `${j.scope || ''} (${j.country})`.trim() : (j.scope || ''),
      match_reason: j.match_reason || '',
    }));
  }
  parsed.source = 'gemini';
  return parsed;
}

export async function generateEligibilityReport(candidate, resumeText = '') {
  let report;
  if (geminiConfigured()) {
    try {
      report = await callGemini(candidate, resumeText);
    } catch (err) {
      console.warn('[gemini] falling back to rules:', err.message);
      report = buildFallbackReport(candidate, resumeText);
    }
  } else {
    report = buildFallbackReport(candidate, resumeText);
  }

  return {
    report,
    whatsappText: reportToWhatsAppText(report, candidate.name || 'Candidate'),
    emailHtml: reportToHtml(report, candidate.name || 'Candidate'),
    emailText: reportToWhatsAppText(report, candidate.name || 'Candidate'),
  };
}
