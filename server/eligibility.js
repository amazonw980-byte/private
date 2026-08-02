// Country medical-board style pre-eligibility rules for onboarding Step 1.

export const COUNTRIES = [
  { id: 'qatar', label: 'Qatar' },
  { id: 'uae', label: 'United Arab Emirates' },
  { id: 'saudi', label: 'Saudi Arabia' },
  { id: 'bahrain', label: 'Bahrain' },
  { id: 'oman', label: 'Oman' },
  { id: 'kuwait', label: 'Kuwait' },
  { id: 'uk', label: 'United Kingdom' },
];

export const PROFESSIONS = ['Nurse', 'Doctor', 'Pharmacist'];

/** Experience dropdown value → minimum years represented */
const EXP_YEARS = {
  '1 Year': 1,
  '2 Years': 2,
  '3 Years': 3,
  '4 Years': 4,
  '5+ Years': 5,
};

/** Typical overseas-licensing floors by destination (age + experience only). */
const BOARD_CRITERIA = {
  qatar:   { minAge: 21, maxAge: 55, minExperience: 2, board: 'DHP (Qatar)' },
  uae:     { minAge: 21, maxAge: 60, minExperience: 2, board: 'DHA / MOHAP / DOH' },
  saudi:   { minAge: 21, maxAge: 60, minExperience: 2, board: 'SCFHS' },
  bahrain: { minAge: 21, maxAge: 55, minExperience: 2, board: 'NHRA' },
  oman:    { minAge: 21, maxAge: 55, minExperience: 2, board: 'OMSB' },
  kuwait:  { minAge: 21, maxAge: 55, minExperience: 2, board: 'MOH Kuwait' },
  uk:      { minAge: 21, maxAge: 65, minExperience: 1, board: 'NMC / GMC / GPhC' },
};

/** Normalize target countries from array, JSON string, or single id. */
export function normalizeCountries(raw) {
  if (Array.isArray(raw)) {
    return [...new Set(raw.map((x) => String(x || '').trim()).filter(Boolean))];
  }
  if (raw == null || raw === '') return [];
  const s = String(raw).trim();
  if (s.startsWith('[')) {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) return normalizeCountries(parsed);
    } catch { /* fall through */ }
  }
  if (s.includes(',')) {
    return [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))];
  }
  return [s];
}

export function countryLabels(ids) {
  return normalizeCountries(ids).map((id) => {
    const c = COUNTRIES.find((x) => x.id === id);
    return c ? c.label : id;
  });
}

/** Doctors often need slightly more post-qualification experience. */
function experienceRequired(countryId, profession) {
  const base = BOARD_CRITERIA[countryId]?.minExperience ?? 2;
  if ((profession || '').toLowerCase() === 'doctor') return Math.max(base, 2);
  return base;
}

/**
 * Check one destination. Shared profile fields validated by the multi wrapper.
 * @returns {{ eligible: boolean, reasons: string[], message: string, criteria: object }}
 */
export function checkPreEligibility(profile) {
  const {
    full_name: name,
    age,
    target_country: countryId,
    work_experience: experience,
    profession,
  } = profile || {};

  const reasons = [];
  const country = COUNTRIES.find((c) => c.id === countryId);
  const criteria = BOARD_CRITERIA[countryId];

  if (!name || !String(name).trim()) reasons.push('Please enter your full name.');
  if (!profession || !PROFESSIONS.includes(profession)) {
    reasons.push('Please choose a profession (Nurse, Doctor, or Pharmacist).');
  }
  if (!country || !criteria) {
    reasons.push('Please select a valid target country.');
    return {
      eligible: false,
      reasons,
      message: reasons.join(' '),
      criteria: null,
      country_id: countryId || null,
      country: null,
    };
  }

  const ageNum = parseInt(age, 10);
  const expYears = EXP_YEARS[experience];
  const needExp = experienceRequired(countryId, profession);
  const countryLabel = country.label;

  if (!Number.isFinite(ageNum)) {
    reasons.push('Please enter a valid age.');
  } else {
    if (ageNum < criteria.minAge) {
      reasons.push(
        `For ${countryLabel} (${criteria.board}), candidates usually need to be at least ${criteria.minAge}. You entered ${ageNum}.`
      );
    }
    if (ageNum > criteria.maxAge) {
      reasons.push(
        `For overseas licensing in ${countryLabel}, the typical upper age for new applications is ${criteria.maxAge}. You entered ${ageNum}.`
      );
    }
  }

  if (!Number.isFinite(expYears)) {
    reasons.push('Please select your work experience.');
  } else if (expYears < needExp) {
    reasons.push(
      `${countryLabel} (${criteria.board}) typically asks for at least ${needExp} year${needExp === 1 ? '' : 's'} of relevant clinical experience for ${profession || 'your profession'}. Your selection (${experience}) is below that floor.`
    );
  }

  if (reasons.length) {
    return {
      eligible: false,
      reasons,
      message:
        `We're sorry — based on what you shared, you do not yet meet the minimum criteria for ${countryLabel}. ` +
        reasons.join(' ') +
        ' When these are in place, you are welcome to check again.',
      criteria: { ...criteria, minExperience: needExp, country: countryLabel },
      country_id: countryId,
      country: countryLabel,
    };
  }

  return {
    eligible: true,
    reasons: [],
    message: `You meet the initial criteria for ${countryLabel}.`,
    criteria: { ...criteria, minExperience: needExp, country: countryLabel },
    country_id: countryId,
    country: countryLabel,
  };
}

/**
 * Multi-country eligibility. Candidate is eligible if at least one selected
 * destination passes. Failed destinations are listed with specific reasons.
 */
export function checkPreEligibilityMulti(profile) {
  const countries = normalizeCountries(
    profile?.target_countries ?? profile?.target_country
  );

  const baseIssues = [];
  if (!profile?.full_name || !String(profile.full_name).trim()) {
    baseIssues.push('Please enter your full name.');
  }
  if (!profile?.profession || !PROFESSIONS.includes(profile.profession)) {
    baseIssues.push('Please choose a profession (Nurse, Doctor, or Pharmacist).');
  }
  if (!profile?.age && profile?.age !== 0) {
    baseIssues.push('Please enter a valid age.');
  }
  if (!profile?.work_experience) {
    baseIssues.push('Please select your work experience.');
  }
  if (!countries.length) {
    baseIssues.push('Please select at least one target country.');
  }

  if (baseIssues.length) {
    return {
      eligible: false,
      reasons: baseIssues,
      message: baseIssues.join(' '),
      results: [],
      passed_countries: [],
      failed_countries: [],
      target_countries: countries,
    };
  }

  const results = countries.map((id) =>
    checkPreEligibility({ ...profile, target_country: id })
  );
  const passed = results.filter((r) => r.eligible);
  const failed = results.filter((r) => !r.eligible);

  if (!passed.length) {
    const reasons = failed.flatMap((r) => r.reasons);
    return {
      eligible: false,
      reasons,
      message:
        `We're sorry — based on what you shared, you do not yet meet the minimum criteria for any of your selected destinations. ` +
        reasons.join(' ') +
        ' When these are in place, you are welcome to check again. We are happy to advise on how to close the gap.',
      results,
      passed_countries: [],
      failed_countries: failed.map((r) => ({
        id: r.country_id,
        label: r.country,
        reasons: r.reasons,
      })),
      target_countries: countries,
    };
  }

  const passedLabels = passed.map((r) => r.country);
  let message = `Great news — you meet the initial criteria for ${passedLabels.join(', ')}. Continue to verify your contact details and upload documents.`;
  if (failed.length) {
    message +=
      ` Note: ${failed.map((r) => r.country).join(', ')} did not clear the minimum floors yet` +
      ` (${failed.flatMap((r) => r.reasons).join('; ')}). You can still proceed with the destinations that passed.`;
  }

  return {
    eligible: true,
    reasons: failed.flatMap((r) => r.reasons),
    message,
    results,
    passed_countries: passed.map((r) => ({
      id: r.country_id,
      label: r.country,
      board: r.criteria?.board,
    })),
    failed_countries: failed.map((r) => ({
      id: r.country_id,
      label: r.country,
      reasons: r.reasons,
    })),
    target_countries: passed.map((r) => r.country_id), // store destinations that passed
  };
}

/** List destinations where this profile clears the same floors (for reports). */
export function eligibleCountriesFor(profile) {
  const preferred = normalizeCountries(
    profile?.target_countries ?? profile?.target_country
  );
  const out = [];
  for (const c of COUNTRIES) {
    const result = checkPreEligibility({ ...profile, target_country: c.id });
    if (result.eligible) {
      out.push({
        id: c.id,
        label: c.label,
        board: BOARD_CRITERIA[c.id].board,
        preferred: preferred.includes(c.id),
      });
    }
  }
  // Preferred / selected destinations first
  out.sort((a, b) => Number(b.preferred) - Number(a.preferred));
  return out;
}

export function licensingHints(profession, countryId) {
  const p = (profession || '').toLowerCase();
  const exams = {
    nurse: {
      qatar: 'Qatar Prometric (DHP)',
      uae: 'DHA / MOHAP / DOH Prometric',
      saudi: 'Saudi Nursing Licensing Exam (SNLE)',
      bahrain: 'NHRA nursing assessment',
      oman: 'OMSB qualifying exam',
      kuwait: 'Kuwait MOH exam',
      uk: 'NMC CBT + OSCE',
    },
    doctor: {
      qatar: 'Qatar Prometric physician exam',
      uae: 'DHA / MOH / DOH physician exam',
      saudi: 'Saudi Medical Licensing Exam (SMLE)',
      bahrain: 'NHRA physician assessment',
      oman: 'OMSB physician exam',
      kuwait: 'Kuwait MOH physician exam',
      uk: 'PLAB 1 & 2 (or accepted postgraduate route)',
    },
    pharmacist: {
      qatar: 'Qatar Prometric pharmacy exam',
      uae: 'DHA / MOH pharmacy exam',
      saudi: 'Saudi Pharmacist Licensure Exam (SPLE)',
      bahrain: 'NHRA pharmacy assessment',
      oman: 'OMSB pharmacy exam',
      kuwait: 'Kuwait MOH pharmacy exam',
      uk: 'GPhC registration assessment',
    },
  };
  const map = exams[p] || exams.nurse;
  return map[countryId] || 'Licensing exam as required by the local regulator';
}
