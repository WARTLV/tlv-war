// Command List (pause → "רשימת מהלכים"), built from the fighter's own data file,
// so it can never drift from what the engine actually does.
// Notation: arrows for directions (as if facing right), 1 2 3 4 = limbs.

const ARROW = { f: '→', b: '←', u: '↑', d: '↓', uf: '↗', ub: '↖', df: '↘', db: '↙', n: '★' };
const LEVEL = { H: ['גבוה', 'lv-h'], M: ['אמצע', 'lv-m'], L: ['נמוך', 'lv-l'], T: ['זריקה', 'lv-t'], U: ['בלתי-חסים', 'lv-u'] };

function tok(t) {
  if (t === 'ws') return '<span class="cl-tag">קם מכריעה</span>';
  if (ARROW[t]) return `<span class="cl-dir">${ARROW[t]}</span>`;
  if (/^[1-4]$/.test(t)) return `<span class="cl-btn b${t}">${t}</span>`;
  if (t === 'hold') return '<span class="cl-tag">החזקה</span>';
  if (t === 'tap') return '<span class="cl-tag">הקשה</span>';
  return `<span class="cl-tag">${t}</span>`;
}

// "f,f+1+2" -> glyphs. ',' = then, '+' = together
export function renderInput(str) {
  return `<span class="cl-in">${str.split(',').map((part) => part.split('+').map(tok).join('<i>+</i>')).join('<i class="sep"> </i>')}</span>`;
}

// Universal system — same for every fighter (GDD §3–4)
export const BASICS = [
  ['הליכה קדימה / אחורה', 'f|b', 'החזקה'],
  ['שמירה עומדת (גבוה + אמצע)', 'b', 'החזקה · גם עמידה במקום חוסמת'],
  ['שמירה נמוכה', 'db', 'החזקה · כריעה מתחמקת ממכות גבוהות'],
  ['כריעה', 'd', 'החזקה'],
  ['צעד צד לעומק / לחזית', 'u|d', 'הקשה קצרה · מתחמק ממכות ישרות'],
  ['קפיצה (במקום / קדימה / אחורה)', 'u|uf|ub', 'החזקה'],
  ['דאש', 'f,f', ''],
  ['ריצה', 'f,f', 'והחזקת → · אחרי 4 צעדים: הסתערות כתף בלתי-חסימה'],
  ['צ׳ופ בריצה / החלקה', '1+2|4', 'תוך כדי ריצה'],
  ['SUPER CHARGE', '1+2+3+4', 'אין שמירה · המכה הבאה = מכת נגד ונזק גם בחסימה'],
  ['בק-דאש', 'b,b', ''],
  ['זריקה שמאלית / ימנית', '1+3|2+4', 'לא נחסמת'],
  ['שבירת זריקה', '1|2', 'לפי היד שתפסה — מיד כשנתפסים'],
  ['גלגול קימה (אוקמי)', '1', 'ברגע הנחיתה · לא אחרי זריקה'],
  ['התאוששות מהירה', '2|3|4', 'ברגע הנחיתה · לא אחרי זריקה'],
  ['קימה / גלגול', 'u|b|f', 'כשאתה על הרצפה'],
  ['בעיטת קימה נמוכה / אמצע', '3|4', 'כשאתה על הרצפה'],
  ['ספרינג קיק', 'b,b+3+4', 'כשאתה על הרצפה'],
  ['מכה על יריב שוכב', 'd+3+4', ''],
  ['RAGE ART', '2+3', 'כשמד ה-RAGE מלא · פעם בקרב'],
];

function reactionNote(m) {
  const n = [];
  if (m.reaction === 'launch') n.push('מקפיץ לג׳אגל');
  if (m.reaction === 'knockdown') n.push('מפיל');
  if (m.reaction === 'crumple') n.push('מקריס');
  if (m.chReaction && m.chReaction !== m.reaction) n.push(`בקאונטר: ${({ knockdown: 'מפיל', crumple: 'מקריס', launch: 'מקפיץ' })[m.chReaction] || m.chReaction}`);
  if (m.tracking === 'homing') n.push('עוקב אחרי צעד צד');
  if (m.hitsDown) n.push('פוגע בשוכב');
  if (m.hits > 1) n.push(`${m.hits} פגיעות`);
  if (m.rage) n.push('RAGE');
  if (m.breakBtn) n.push(`שבירה: ${m.breakBtn}`);
  return n.join(' · ');
}

export function buildCommandList(def, fullInputOf) {
  const moves = def.moves.filter((m) => !m.hidden);
  // order: strings first by how they are entered, then specials
  const byId = new Map(moves.map((m) => [m.id, m]));
  const rows = [];
  for (const m of moves.slice().sort((a, b) => (a.order ?? 50) - (b.order ?? 50))) {
    const input = fullInputOf ? fullInputOf(m, byId) : m.input;
    const [lvl, cls] = LEVEL[m.level] || ['', ''];
    rows.push(`<tr><td class="cl-name">${m.name}</td><td>${renderInput(input)}</td>
      <td><span class="cl-lv ${cls}">${lvl}</span></td><td class="cl-dmg">${Math.round(m.damage * def.stats.dmg)}</td>
      <td class="cl-note">${reactionNote(m)}</td></tr>`);
  }
  const basics = BASICS.map(([name, input, note]) => `<tr><td class="cl-name">${name}</td>
    <td>${input.split('|').map(renderInput).join(' <i>/</i> ')}</td><td></td><td></td><td class="cl-note">${note}</td></tr>`).join('');
  return `
    <div class="cl-tabs"><button data-tab="moves" class="on">מהלכים · ${def.name}</button><button data-tab="basics">תנועה והגנה</button></div>
    <div class="cl-pane" data-pane="moves"><table class="cl"><tr><th>מהלך</th><th>פקודה</th><th>רמה</th><th>נזק</th><th>הערות</th></tr>${rows.join('')}</table></div>
    <div class="cl-pane hide" data-pane="basics"><table class="cl"><tr><th>פעולה</th><th>פקודה</th><th></th><th></th><th>הערות</th></tr>${basics}</table></div>`;
}

// Combo-only follow-ups are shown as the full string ("1,1" instead of "1")
export function fullInput(m, byId) {
  if (!m.comboOnly) return m.input;
  for (const p of byId.values()) {
    if (p.cancel && p.cancel.into.includes(m.id)) return `${fullInput(p, byId)},${m.input}`;
  }
  return m.input;
}
