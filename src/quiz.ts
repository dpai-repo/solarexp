/**
 * Hybrid quiz (HANDOFF §3.4):
 *  - recall questions GENERATED from facts.json at runtime (no hand-copied
 *    facts; distractors are other bodies' values for the same field);
 *  - a small curated conceptual bank (quiz-bank.json), every item citing a
 *    NASA glossary definition;
 * scoring persisted in localStorage, per-planet + overall.
 */
import { facts, factsSource, type Facts } from "./model";
import bankData from "./data/quiz-bank.json";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const STORE_KEY = "solarexp-quiz-v1";

interface BankItem {
  id: string;
  question: string;
  choices: string[];
  answer: number;
  explain: string;
  sourceUrl: string;
}

interface Question {
  text: string;
  choices: string[];
  answer: number; // index into choices
  explain: string;
  sourceUrl: string;
  sourceLabel: string;
  planetId: string | null; // for per-planet scoring
}

interface ScoreMap { overall: { c: number; a: number }; planets: Record<string, { c: number; a: number }> }

function loadScore(): ScoreMap {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const s = JSON.parse(raw) as ScoreMap;
      if (s && s.overall && s.planets) return s;
    }
  } catch { /* corrupted store -> reset */ }
  return { overall: { c: 0, a: 0 }, planets: {} };
}
function saveScore(s: ScoreMap) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function pick<T>(arr: T[], n: number): T[] {
  return shuffle(arr).slice(0, n);
}

// ---- generated questions -------------------------------------------------------

const SUPERLATIVES: { field: keyof Facts; phrase: string; max: boolean }[] = [
  { field: "surfaceGravityMs2", phrase: "the strongest surface gravity", max: true },
  { field: "meanRadiusKm", phrase: "the largest mean radius", max: true },
  { field: "densityKgM3", phrase: "the highest density", max: true },
  { field: "escapeVelocityKms", phrase: "the highest escape velocity", max: true },
  { field: "blackbodyTempK", phrase: "the hottest black-body temperature", max: true },
  { field: "orbitalPeriodDays", phrase: "the longest orbital period", max: true },
  { field: "dayLengthHrs", phrase: "the longest day (rotation period)", max: true },
  { field: "moons", phrase: "the most moons", max: true },
  { field: "orbitEccentricity", phrase: "the most eccentric orbit", max: true },
  { field: "meanOrbitalVelocityKms", phrase: "the fastest mean orbital velocity", max: true },
  { field: "semimajorAxisKm", phrase: "the greatest distance from the Sun", max: true },
];

function superlativeQuestion(): Question {
  const s = SUPERLATIVES[Math.floor(Math.random() * SUPERLATIVES.length)];
  const sorted = facts.slice().sort((a, b) => (s.max ? (b[s.field] as number) - (a[s.field] as number) : (a[s.field] as number) - (b[s.field] as number)));
  const winner = sorted[0];
  const others = pick(facts.filter((f) => f.id !== winner.id), 3);
  const names = shuffle([winner, ...others]).map((f) => f.id[0].toUpperCase() + f.id.slice(1));
  const value = winner[s.field] as number;
  return {
    text: `Which planet has ${s.phrase}?`,
    choices: names,
    answer: names.indexOf(winner.id[0].toUpperCase() + winner.id.slice(1)),
    explain: `${winner.id[0].toUpperCase() + winner.id.slice(1)}: ${value.toLocaleString(undefined, { maximumFractionDigits: 4 })} — the extreme value across the eight planets in the project's fact data.`,
    sourceUrl: `https://zenodo.org/records/${factsSource.conceptDoi.replace("10.5281/zenodo.", "")}`,
    sourceLabel: factsSource.citation,
    planetId: winner.id,
  };
}

const NUMERIC_FIELDS: { field: keyof Facts; label: string; digits: number; suffix: string }[] = [
  { field: "meanRadiusKm", label: "mean radius", digits: 0, suffix: "km" },
  { field: "densityKgM3", label: "density", digits: 0, suffix: "kg/m³" },
  { field: "surfaceGravityMs2", label: "surface gravity", digits: 2, suffix: "m/s²" },
  { field: "escapeVelocityKms", label: "escape velocity", digits: 2, suffix: "km/s" },
  { field: "blackbodyTempK", label: "black-body temperature", digits: 1, suffix: "K" },
  { field: "dayLengthHrs", label: "day length", digits: 2, suffix: "hrs" },
  { field: "orbitalPeriodDays", label: "orbital period", digits: 1, suffix: "days" },
  { field: "moons", label: "number of moons", digits: 0, suffix: "" },
  { field: "meanOrbitalVelocityKms", label: "mean orbital velocity", digits: 2, suffix: "km/s" },
  { field: "orbitEccentricity", label: "orbital eccentricity", digits: 4, suffix: "" },
];

function numericQuestion(): Question {
  const nf = NUMERIC_FIELDS[Math.floor(Math.random() * NUMERIC_FIELDS.length)];
  const target = facts[Math.floor(Math.random() * facts.length)];
  const name = target.id[0].toUpperCase() + target.id.slice(1);
  const fmt = (v: number) => `${v.toLocaleString(undefined, { maximumFractionDigits: nf.digits })}${nf.suffix ? ` ${nf.suffix}` : ""}`;
  const correct = fmt(target[nf.field] as number);
  const distractors = pick(facts.filter((f) => f.id !== target.id), 3)
    .map((f) => fmt(f[nf.field] as number))
    .filter((v) => v !== correct);
  // guarantee 3 distinct wrong answers
  while (distractors.length < 3) {
    const f = facts[Math.floor(Math.random() * facts.length)];
    const v = fmt(f[nf.field] as number);
    if (v !== correct && !distractors.includes(v)) distractors.push(v);
  }
  const choices = shuffle([correct, ...distractors]);
  return {
    text: `What is ${name}'s ${nf.label}?`,
    choices,
    answer: choices.indexOf(correct),
    explain: `${name}: ${correct} (NASA NSSDCA fact sheet value carried in the project's data).`,
    sourceUrl: `https://zenodo.org/records/${factsSource.conceptDoi.replace("10.5281/zenodo.", "")}`,
    sourceLabel: factsSource.citation,
    planetId: target.id,
  };
}

function curatedQuestion(item: BankItem): Question {
  return {
    text: item.question,
    choices: item.choices,
    answer: item.answer,
    explain: item.explain,
    sourceUrl: item.sourceUrl,
    sourceLabel: "NASA Science glossary",
    planetId: null,
  };
}

function makeRound(): Question[] {
  const generated = [superlativeQuestion(), numericQuestion(), superlativeQuestion(), numericQuestion(), superlativeQuestion(), numericQuestion()];
  const curated = pick(bankData.items as BankItem[], 4).map(curatedQuestion);
  return shuffle([...generated, ...curated]);
}

// ---- UI --------------------------------------------------------------------------

let round: Question[] = [];
let qi = 0;
let answered = false;

function scoreLine(s: ScoreMap): string {
  return `Saved score: ${s.overall.c}/${s.overall.a} overall`;
}

function renderQuestion() {
  const root = $("quiz-body");
  root.innerHTML = "";
  const q = round[qi];
  answered = false;

  const head = document.createElement("p");
  head.className = "quiz-progress";
  head.textContent = `Question ${qi + 1} of ${round.length}`;
  root.appendChild(head);

  const saved = document.createElement("p");
  saved.className = "quiz-saved";
  saved.textContent = scoreLine(loadScore());
  root.appendChild(saved);

  const qText = document.createElement("p");
  qText.className = "quiz-q";
  qText.textContent = q.text;
  root.appendChild(qText);

  const group = document.createElement("div");
  group.className = "quiz-choices";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Answer choices");
  const feedback = document.createElement("p");
  feedback.className = "quiz-feedback";
  feedback.setAttribute("aria-live", "polite");
  const nextBtn = document.createElement("button");
  nextBtn.className = "quiz-next";
  nextBtn.textContent = qi + 1 < round.length ? "Next question" : "See results";
  nextBtn.hidden = true;

  q.choices.forEach((choice, i) => {
    const b = document.createElement("button");
    b.className = "quiz-choice";
    b.textContent = choice;
    b.addEventListener("click", () => {
      if (answered) return;
      answered = true;
      const correct = i === q.answer;
      b.classList.add(correct ? "quiz-right" : "quiz-wrong");
      if (!correct) group.children[q.answer].classList.add("quiz-right");
      feedback.textContent = correct
        ? "Correct! " + q.explain
        : `Not quite — the answer is "${q.choices[q.answer]}". ` + q.explain;
      const src = document.createElement("a");
      src.href = q.sourceUrl;
      src.target = "_blank";
      src.rel = "noopener";
      src.textContent = q.sourceLabel;
      feedback.appendChild(document.createTextNode(" Source: "));
      feedback.appendChild(src);

      const s = loadScore();
      s.overall.a++; if (correct) s.overall.c++;
      if (q.planetId) {
        const p = s.planets[q.planetId] ?? { c: 0, a: 0 };
        p.a++; if (correct) p.c++;
        s.planets[q.planetId] = p;
      }
      saveScore(s);
      saved.textContent = scoreLine(s);
      for (const btn of group.children) (btn as HTMLButtonElement).disabled = true;
      nextBtn.hidden = false;
      nextBtn.focus();
    });
    group.appendChild(b);
  });

  root.append(group, feedback, nextBtn);
  nextBtn.addEventListener("click", () => {
    qi++;
    if (qi < round.length) renderQuestion();
    else renderResults();
  });
}

function renderResults() {
  const root = $("quiz-body");
  root.innerHTML = "";
  const s = loadScore();
  // This round's tally is not tracked separately; show the persisted totals.
  const h = document.createElement("h3");
  h.textContent = "Quiz complete";
  root.appendChild(h);
  const p = document.createElement("p");
  p.className = "quiz-result";
  p.textContent = `${scoreLine(s)} — kept in your browser (localStorage) across visits.`;
  root.appendChild(p);

  const planets = Object.entries(s.planets).filter(([, v]) => v.a > 0)
    .sort((a, b) => b[1].a - a[1].a);
  if (planets.length) {
    const table = document.createElement("table");
    table.className = "quiz-table";
    table.innerHTML = "<thead><tr><th scope=\"col\">Planet</th><th scope=\"col\">Correct</th><th scope=\"col\">Asked</th></tr></thead>";
    const tb = document.createElement("tbody");
    for (const [id, v] of planets) {
      const tr = document.createElement("tr");
      const name = id[0].toUpperCase() + id.slice(1);
      tr.innerHTML = `<td>${name}</td><td>${v.c}</td><td>${v.a}</td>`;
      tb.appendChild(tr);
    }
    table.appendChild(tb);
    root.appendChild(table);
  }

  const again = document.createElement("button");
  again.textContent = "Play again";
  again.addEventListener("click", startRound);
  const reset = document.createElement("button");
  reset.textContent = "Reset saved score";
  reset.addEventListener("click", () => {
    saveScore({ overall: { c: 0, a: 0 }, planets: {} });
    renderResults();
  });
  root.append(again, reset);
}

function startRound() {
  round = makeRound();
  qi = 0;
  renderQuestion();
}

let built = false;
export function initQuiz() {
  if (built) return;
  built = true;
  $("btn-quiz").addEventListener("click", () => {
    ($("quiz") as HTMLDialogElement).showModal();
    if (!round.length) startRound();
  });
}