import db from './schema.js';

function count(sql) {
  return db.prepare(sql).get().c;
}

export function seedMockTestIfEmpty() {
  if (count('SELECT COUNT(*) AS c FROM mt_exams') > 0) return { seeded: false };

  const qa = db.prepare('INSERT INTO mt_countries (name, code) VALUES (?, ?)').run('Qatar', 'QA');
  const uae = db.prepare('INSERT INTO mt_countries (name, code) VALUES (?, ?)').run('United Arab Emirates', 'AE');
  const sa = db.prepare('INSERT INTO mt_countries (name, code) VALUES (?, ?)').run('Saudi Arabia', 'SA');

  const nurseQa = db.prepare(
    'INSERT INTO mt_professions (country_id, name, description) VALUES (?, ?, ?)'
  ).run(qa.lastInsertRowid, 'Nurse', 'Nursing professionals for Gulf licensing');
  const pharmUae = db.prepare(
    'INSERT INTO mt_professions (country_id, name, description) VALUES (?, ?, ?)'
  ).run(uae.lastInsertRowid, 'Pharmacist', 'Pharmacy licensing track');
  const docSa = db.prepare(
    'INSERT INTO mt_professions (country_id, name, description) VALUES (?, ?, ?)'
  ).run(sa.lastInsertRowid, 'Doctor', 'Physician licensing track');

  const roleIcu = db.prepare(
    'INSERT INTO mt_job_roles (profession_id, name, description, required_skills) VALUES (?, ?, ?, ?)'
  ).run(nurseQa.lastInsertRowid, 'ICU Staff Nurse', 'Critical care nursing', 'ventilation,hemodynamics,infection control');
  const roleWard = db.prepare(
    'INSERT INTO mt_job_roles (profession_id, name, description, required_skills) VALUES (?, ?, ?, ?)'
  ).run(nurseQa.lastInsertRowid, 'Ward Nurse', 'General medical-surgical nursing', 'medication,assessment,documentation');
  db.prepare(
    'INSERT INTO mt_job_roles (profession_id, name, description, required_skills) VALUES (?, ?, ?, ?)'
  ).run(pharmUae.lastInsertRowid, 'Hospital Pharmacist', 'Inpatient pharmacy', 'dispensing,clinical review');
  db.prepare(
    'INSERT INTO mt_job_roles (profession_id, name, description, required_skills) VALUES (?, ?, ?, ?)'
  ).run(docSa.lastInsertRowid, 'Medical Officer', 'General physician roles', 'diagnosis,emergency');

  const instructions = [
    'This is a computer-based mock examination for licensing preparation.',
    'Do not leave full-screen mode or switch tabs during the timed mock test.',
    'Each question may carry positive marks; incorrect answers may attract negative marks where configured.',
    'You may navigate freely between questions and mark items for review.',
    'The timer is enforced by the server. When time expires the test is submitted automatically.',
    'A standard website cannot fully block OS screenshots, external recorders, or secondary devices — browser-level integrity controls still apply.',
    'By starting you confirm the answers submitted are your own work.',
  ].join('\n\n');

  const exam1 = db.prepare(`
    INSERT INTO mt_exams
      (name, slug, description, country_id, profession_id, job_role_id, certification,
       default_duration_min, passing_percent, negative_marking, calculator_type,
       fullscreen_required, max_integrity_warnings, instructions, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'basic', 1, 3, ?, 'active')
  `).run(
    'Qatar Nursing Prometric-Style Mock',
    'qatar-nursing-prometric-mock',
    'Full-length style practice for Qatar nursing qualifying pathways. Not affiliated with any official testing vendor.',
    qa.lastInsertRowid,
    nurseQa.lastInsertRowid,
    roleIcu.lastInsertRowid,
    'DHP / Prometric-style prep',
    45,
    60,
    instructions
  );

  const exam2 = db.prepare(`
    INSERT INTO mt_exams
      (name, slug, description, country_id, profession_id, job_role_id, certification,
       default_duration_min, passing_percent, negative_marking, calculator_type,
       fullscreen_required, max_integrity_warnings, instructions, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'scientific', 1, 3, ?, 'active')
  `).run(
    'UAE DHA Pharmacy Prep Mock',
    'uae-dha-pharmacy-mock',
    'Sectional pharmacy knowledge practice for UAE DHA-style preparation.',
    uae.lastInsertRowid,
    pharmUae.lastInsertRowid,
    null,
    'DHA Pharmacy',
    30,
    55,
    instructions
  );

  const subFund = db.prepare(
    'INSERT INTO mt_subjects (exam_id, name, description, sort_order) VALUES (?, ?, ?, ?)'
  ).run(exam1.lastInsertRowid, 'Fundamentals of Nursing', 'Core nursing concepts', 1);
  const subCrit = db.prepare(
    'INSERT INTO mt_subjects (exam_id, name, description, sort_order) VALUES (?, ?, ?, ?)'
  ).run(exam1.lastInsertRowid, 'Critical Care', 'ICU and emergency', 2);
  const subPharm = db.prepare(
    'INSERT INTO mt_subjects (exam_id, name, description, sort_order) VALUES (?, ?, ?, ?)'
  ).run(exam2.lastInsertRowid, 'Clinical Pharmacy', 'Therapeutics and safety', 1);

  const t1 = db.prepare('INSERT INTO mt_topics (subject_id, name, weightage) VALUES (?, ?, ?)').run(subFund.lastInsertRowid, 'Vital Signs', 1);
  const t2 = db.prepare('INSERT INTO mt_topics (subject_id, name, weightage) VALUES (?, ?, ?)').run(subFund.lastInsertRowid, 'Infection Control', 1);
  const t3 = db.prepare('INSERT INTO mt_topics (subject_id, name, weightage) VALUES (?, ?, ?)').run(subCrit.lastInsertRowid, 'Ventilation', 1);
  const t4 = db.prepare('INSERT INTO mt_topics (subject_id, name, weightage) VALUES (?, ?, ?)').run(subPharm.lastInsertRowid, 'Drug Safety', 1);

  const insertQ = db.prepare(`
    INSERT INTO mt_questions
      (exam_id, subject_id, topic_id, question_type, question_text, explanation, difficulty,
       marks, negative_marks, source_type, source_year, is_previous_year, review_status, active,
       country, profession, job_role)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', 1, ?, ?, ?)
  `);
  const insertOpt = db.prepare(`
    INSERT INTO mt_question_options (question_id, option_label, option_text, is_correct, display_order)
    VALUES (?, ?, ?, ?, ?)
  `);

  const bank = [
    {
      exam: exam1.lastInsertRowid, subject: subFund.lastInsertRowid, topic: t1.lastInsertRowid,
      type: 'single_choice', diff: 'easy',
      text: 'A normal resting adult heart rate is typically within which range?',
      expl: 'Normal adult resting heart rate is generally 60–100 beats per minute.',
      opts: [['A', '40–50 bpm', 0], ['B', '60–100 bpm', 1], ['C', '110–140 bpm', 0], ['D', '20–40 bpm', 0]],
      country: 'Qatar', profession: 'Nurse', role: 'ICU Staff Nurse', year: '2022', prev: 1,
    },
    {
      exam: exam1.lastInsertRowid, subject: subFund.lastInsertRowid, topic: t1.lastInsertRowid,
      type: 'single_choice', diff: 'medium',
      text: 'Which vital-sign change most urgently suggests hypovolemic shock in an adult?',
      expl: 'Tachycardia with hypotension is a classic early compensatory pattern in hypovolemia.',
      opts: [['A', 'Bradycardia with hypertension', 0], ['B', 'Tachycardia with hypotension', 1], ['C', 'Normal HR with fever only', 0], ['D', 'Isolated mild tachypnea', 0]],
      country: 'Qatar', profession: 'Nurse', role: 'Ward Nurse', year: '2023', prev: 1,
    },
    {
      exam: exam1.lastInsertRowid, subject: subFund.lastInsertRowid, topic: t2.lastInsertRowid,
      type: 'single_choice', diff: 'easy',
      text: 'The single most effective measure to prevent healthcare-associated infection is:',
      expl: 'Hand hygiene remains the cornerstone of infection prevention.',
      opts: [['A', 'Wearing jewellery', 0], ['B', 'Hand hygiene', 1], ['C', 'Skipping PPE when rushed', 0], ['D', 'Reusing single-use gloves', 0]],
      country: 'Qatar', profession: 'Nurse', role: 'Ward Nurse', year: '2021', prev: 1,
    },
    {
      exam: exam1.lastInsertRowid, subject: subFund.lastInsertRowid, topic: t2.lastInsertRowid,
      type: 'true_false', diff: 'easy',
      text: 'Alcohol-based hand rub is appropriate when hands are visibly soiled with blood.',
      expl: 'Visibly soiled hands require soap and water washing first.',
      opts: [['A', 'True', 0], ['B', 'False', 1]],
      country: 'Qatar', profession: 'Nurse', role: 'Ward Nurse', year: '2020', prev: 1,
    },
    {
      exam: exam1.lastInsertRowid, subject: subCrit.lastInsertRowid, topic: t3.lastInsertRowid,
      type: 'single_choice', diff: 'hard',
      text: 'A ventilated patient suddenly desaturates. The nurse’s FIRST action should be to:',
      expl: 'Disconnect and manually ventilate with oxygen while assessing the airway/circuit — DOPE mnemonic.',
      opts: [['A', 'Increase sedation immediately', 0], ['B', 'Call the family first', 0], ['C', 'Check airway/circuit and manually ventilate with O₂', 1], ['D', 'Silence the alarm and wait', 0]],
      country: 'Qatar', profession: 'Nurse', role: 'ICU Staff Nurse', year: '2024', prev: 0,
    },
    {
      exam: exam1.lastInsertRowid, subject: subCrit.lastInsertRowid, topic: t3.lastInsertRowid,
      type: 'multiple_select', diff: 'medium',
      text: 'Select ALL signs consistent with respiratory distress:',
      expl: 'Use of accessory muscles, tachypnea, and cyanosis indicate distress.',
      opts: [['A', 'Use of accessory muscles', 1], ['B', 'Cyanosis', 1], ['C', 'Relaxed quiet breathing', 0], ['D', 'Tachypnea', 1]],
      country: 'Qatar', profession: 'Nurse', role: 'ICU Staff Nurse', year: '2023', prev: 0,
    },
    {
      exam: exam1.lastInsertRowid, subject: subFund.lastInsertRowid, topic: t1.lastInsertRowid,
      type: 'numeric', diff: 'medium',
      text: 'A patient weighs 70 kg. IV fluid is ordered at 0.5 mL/kg/hr. What is the hourly rate in mL/hr? (Enter a number)',
      expl: '70 × 0.5 = 35 mL/hr.',
      opts: [['A', '35', 1]],
      country: 'Qatar', profession: 'Nurse', role: 'ICU Staff Nurse', year: '2022', prev: 0,
    },
    {
      exam: exam1.lastInsertRowid, subject: subFund.lastInsertRowid, topic: t2.lastInsertRowid,
      type: 'single_choice', diff: 'medium',
      text: 'Standard precautions apply to:',
      expl: 'Standard precautions apply to all patients regardless of diagnosis.',
      opts: [['A', 'Only infectious patients', 0], ['B', 'All patients', 1], ['C', 'Only ICU patients', 0], ['D', 'Only surgical patients', 0]],
      country: 'Qatar', profession: 'Nurse', role: 'Ward Nurse', year: '2019', prev: 1,
    },
    {
      exam: exam1.lastInsertRowid, subject: subCrit.lastInsertRowid, topic: t3.lastInsertRowid,
      type: 'single_choice', diff: 'hard',
      text: 'High peak airway pressure with low tidal volume on a ventilator most suggests:',
      expl: 'Obstruction or decreased compliance (e.g., kinked tube, biting, pneumothorax, ARDS).',
      opts: [['A', 'Circuit disconnect', 0], ['B', 'Airway obstruction or poor compliance', 1], ['C', 'Normal function', 0], ['D', 'Low FiO₂ only', 0]],
      country: 'Qatar', profession: 'Nurse', role: 'ICU Staff Nurse', year: '2024', prev: 0,
    },
    {
      exam: exam1.lastInsertRowid, subject: subFund.lastInsertRowid, topic: t1.lastInsertRowid,
      type: 'single_choice', diff: 'easy',
      text: 'Normal adult respiratory rate at rest is approximately:',
      expl: 'Typical adult RR is about 12–20 breaths per minute.',
      opts: [['A', '4–8 /min', 0], ['B', '12–20 /min', 1], ['C', '30–40 /min', 0], ['D', '50–60 /min', 0]],
      country: 'Qatar', profession: 'Nurse', role: 'Ward Nurse', year: '2021', prev: 1,
    },
    {
      exam: exam1.lastInsertRowid, subject: subFund.lastInsertRowid, topic: t2.lastInsertRowid,
      type: 'single_choice', diff: 'medium',
      text: 'PPE donning order generally starts with:',
      expl: 'Gown is typically donned first, then mask/respirator, goggles, gloves.',
      opts: [['A', 'Gloves first', 0], ['B', 'Gown first', 1], ['C', 'Shoe covers only', 0], ['D', 'No specific order', 0]],
      country: 'Qatar', profession: 'Nurse', role: 'Ward Nurse', year: '2022', prev: 0,
    },
    {
      exam: exam1.lastInsertRowid, subject: subCrit.lastInsertRowid, topic: t3.lastInsertRowid,
      type: 'single_choice', diff: 'medium',
      text: 'SBAR communication stands for:',
      expl: 'Situation, Background, Assessment, Recommendation.',
      opts: [['A', 'Status, Blood, Airway, Rate', 0], ['B', 'Situation, Background, Assessment, Recommendation', 1], ['C', 'Safety, Bed, Alert, Report', 0], ['D', 'Sign, Breath, Action, Review', 0]],
      country: 'Qatar', profession: 'Nurse', role: 'ICU Staff Nurse', year: '2020', prev: 1,
    },
    // Pharmacy exam questions
    {
      exam: exam2.lastInsertRowid, subject: subPharm.lastInsertRowid, topic: t4.lastInsertRowid,
      type: 'single_choice', diff: 'easy',
      text: 'Which abbreviation is on the ISMP list of error-prone abbreviations and should be avoided?',
      expl: '“U” for units is error-prone and should be written as “units”.',
      opts: [['A', 'mL', 0], ['B', 'U (for units)', 1], ['C', 'mg', 0], ['D', 'kg', 0]],
      country: 'UAE', profession: 'Pharmacist', role: 'Hospital Pharmacist', year: '2023', prev: 1,
    },
    {
      exam: exam2.lastInsertRowid, subject: subPharm.lastInsertRowid, topic: t4.lastInsertRowid,
      type: 'single_choice', diff: 'medium',
      text: 'A major risk of combining MAOIs with SSRIs is:',
      expl: 'Serotonin syndrome is a serious interaction risk.',
      opts: [['A', 'Hypoglycemia only', 0], ['B', 'Serotonin syndrome', 1], ['C', 'Vitamin deficiency', 0], ['D', 'No interaction', 0]],
      country: 'UAE', profession: 'Pharmacist', role: 'Hospital Pharmacist', year: '2022', prev: 1,
    },
    {
      exam: exam2.lastInsertRowid, subject: subPharm.lastInsertRowid, topic: t4.lastInsertRowid,
      type: 'true_false', diff: 'easy',
      text: 'Look-alike/sound-alike (LASA) drugs require extra verification during dispensing.',
      expl: 'LASA pairs are a known source of medication errors.',
      opts: [['A', 'True', 1], ['B', 'False', 0]],
      country: 'UAE', profession: 'Pharmacist', role: 'Hospital Pharmacist', year: '2021', prev: 0,
    },
    {
      exam: exam2.lastInsertRowid, subject: subPharm.lastInsertRowid, topic: t4.lastInsertRowid,
      type: 'single_choice', diff: 'hard',
      text: 'Which monitoring parameter is most critical when initiating warfarin?',
      expl: 'INR guides warfarin dosing and bleeding risk.',
      opts: [['A', 'HbA1c', 0], ['B', 'INR', 1], ['C', 'Amylase', 0], ['D', 'PSA', 0]],
      country: 'UAE', profession: 'Pharmacist', role: 'Hospital Pharmacist', year: '2024', prev: 0,
    },
    {
      exam: exam2.lastInsertRowid, subject: subPharm.lastInsertRowid, topic: t4.lastInsertRowid,
      type: 'single_choice', diff: 'medium',
      text: 'High-alert medications require:',
      expl: 'Independent double-checks and safeguards reduce harm from high-alert meds.',
      opts: [['A', 'No special process', 0], ['B', 'Enhanced safeguards / double-checks', 1], ['C', 'Storage in patient rooms only', 0], ['D', 'Verbal orders only', 0]],
      country: 'UAE', profession: 'Pharmacist', role: 'Hospital Pharmacist', year: '2023', prev: 1,
    },
    {
      exam: exam2.lastInsertRowid, subject: subPharm.lastInsertRowid, topic: t4.lastInsertRowid,
      type: 'numeric', diff: 'medium',
      text: 'A prescription calls for 250 mg. Stock is 125 mg tablets. How many tablets are needed per dose?',
      expl: '250 / 125 = 2 tablets.',
      opts: [['A', '2', 1]],
      country: 'UAE', profession: 'Pharmacist', role: 'Hospital Pharmacist', year: '2022', prev: 0,
    },
    {
      exam: exam2.lastInsertRowid, subject: subPharm.lastInsertRowid, topic: t4.lastInsertRowid,
      type: 'single_choice', diff: 'easy',
      text: 'The “five rights” of medication administration include right patient, drug, dose, route, and:',
      expl: 'Right time is the classic fifth right (systems also add documentation, reason, response).',
      opts: [['A', 'Right time', 1], ['B', 'Right colour', 0], ['C', 'Right brand only', 0], ['D', 'Right invoice', 0]],
      country: 'UAE', profession: 'Pharmacist', role: 'Hospital Pharmacist', year: '2020', prev: 1,
    },
    {
      exam: exam2.lastInsertRowid, subject: subPharm.lastInsertRowid, topic: t4.lastInsertRowid,
      type: 'single_choice', diff: 'hard',
      text: 'Which antibiotic class is most associated with tendon rupture risk, especially in older adults?',
      expl: 'Fluoroquinolones carry a tendon rupture warning.',
      opts: [['A', 'Penicillins', 0], ['B', 'Fluoroquinolones', 1], ['C', 'Macrolides', 0], ['D', 'Tetracyclines', 0]],
      country: 'UAE', profession: 'Pharmacist', role: 'Hospital Pharmacist', year: '2024', prev: 0,
    },
  ];

  for (const q of bank) {
    const info = insertQ.run(
      q.exam, q.subject, q.topic, q.type, q.text, q.expl, q.diff,
      1, q.type === 'numeric' ? 0 : 0.25,
      q.prev ? 'previous_year' : 'bank', q.year, q.prev ? 1 : 0,
      q.country, q.profession, q.role
    );
    q.opts.forEach((o, i) => insertOpt.run(info.lastInsertRowid, o[0], o[1], o[2], i));
  }

  db.prepare(`
    INSERT INTO mt_templates
      (exam_id, name, duration_min, total_questions, difficulty_dist, subject_dist,
       marks_per_q, negative_marks, randomize_questions, randomize_options, test_type, status)
    VALUES (?, ?, ?, ?, ?, ?, 1, 0.25, 1, 1, 'full', 'active')
  `).run(
    exam1.lastInsertRowid,
    'Qatar Nursing Full Mock (10 Q)',
    45,
    10,
    JSON.stringify({ easy: 0.3, medium: 0.5, hard: 0.2 }),
    JSON.stringify({})
  );

  db.prepare(`
    INSERT INTO mt_templates
      (exam_id, name, duration_min, total_questions, difficulty_dist, subject_dist,
       marks_per_q, negative_marks, randomize_questions, randomize_options, test_type, status)
    VALUES (?, ?, ?, ?, ?, ?, 1, 0.25, 1, 1, 'sectional', 'active')
  `).run(
    exam1.lastInsertRowid,
    'Qatar Nursing Quick Practice (10 Q)',
    20,
    10,
    JSON.stringify({ easy: 0.4, medium: 0.4, hard: 0.2 }),
    JSON.stringify({})
  );

  db.prepare(`
    INSERT INTO mt_templates
      (exam_id, name, duration_min, total_questions, difficulty_dist, subject_dist,
       marks_per_q, negative_marks, randomize_questions, randomize_options, test_type, status)
    VALUES (?, ?, ?, ?, ?, ?, 1, 0.25, 1, 1, 'full', 'active')
  `).run(
    exam2.lastInsertRowid,
    'DHA Pharmacy Mock (10 Q)',
    30,
    10,
    JSON.stringify({ easy: 0.3, medium: 0.5, hard: 0.2 }),
    JSON.stringify({})
  );

  return { seeded: true, questions: bank.length };
}
