/**
 * Glossary dialog: renders glossary.json (NASA Science glossary, verbatim
 * definitions with per-term source URLs) with search + letter sections.
 * openGlossary(slug?) can jump to a single term (cross-links from panels).
 */
import { glossary, type GlossaryTerm } from "./model";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

let built = false;
const termEls = new Map<string, HTMLElement>();

function build() {
  if (built) return;
  built = true;
  const root = $("glossary-body");
  root.innerHTML = "";

  const search = document.createElement("input");
  search.type = "search";
  search.id = "glossary-search";
  search.placeholder = "Search terms…";
  search.setAttribute("aria-label", "Search glossary terms");
  const list = document.createElement("div");
  list.id = "glossary-list";
  root.append(search, list);

  // Letter sections, terms in file order (already alphabetical).
  let currentLetter = "";
  let section: HTMLElement | null = null;
  for (const t of glossary) {
    if (t.letter !== currentLetter) {
      currentLetter = t.letter;
      section = document.createElement("section");
      section.className = "glossary-section";
      section.dataset.letter = currentLetter;
      const h = document.createElement("h3");
      h.textContent = currentLetter.toUpperCase();
      section.appendChild(h);
      list.appendChild(section);
    }
    const art = document.createElement("article");
    art.className = "glossary-term";
    art.id = `glossary-${t.slug}`;
    art.dataset.haystack = `${t.term} ${t.definition}`.toLowerCase();

    const h = document.createElement("h4");
    h.textContent = t.term;
    const p = document.createElement("p");
    p.textContent = t.definition;
    const src = document.createElement("p");
    src.className = "term-source";
    const a = document.createElement("a");
    a.href = t.sourceUrl;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = "NASA Science glossary";
    src.append(a, document.createTextNode(` · retrieved ${t.retrieved}`));
    art.append(h, p, src);
    section!.appendChild(art);
    termEls.set(t.slug, art);
  }

  search.addEventListener("input", () => {
    const q = search.value.trim().toLowerCase();
    for (const [slug, el] of termEls) {
      const hay = (el as HTMLElement).dataset.haystack ?? "";
      el.hidden = q !== "" && !hay.includes(q);
      void slug;
    }
    for (const sec of list.querySelectorAll(".glossary-section")) {
      const visible = [...sec.querySelectorAll(".glossary-term")].some((el) => !(el as HTMLElement).hidden);
      (sec as HTMLElement).hidden = !visible;
    }
  });
}

/** Open the glossary dialog, optionally scrolling to and highlighting one term. */
export function openGlossary(slug?: string) {
  build();
  const dlg = $("glossary") as HTMLDialogElement;
  dlg.showModal();
  if (slug) {
    const el = termEls.get(slug);
    if (el) {
      const search = $("glossary-search") as HTMLInputElement;
      search.value = "";
      search.dispatchEvent(new Event("input"));
      el.classList.add("glossary-hit");
      el.scrollIntoView({ block: "center" });
      setTimeout(() => el.classList.remove("glossary-hit"), 2500);
    }
  }
}

export function initGlossary() {
  $("btn-glossary").addEventListener("click", () => openGlossary());
}

// Re-exported for panels that want to check cross-linkability.
export function hasGlossaryTerm(slug: string): boolean {
  return glossary.some((t: GlossaryTerm) => t.slug === slug);
}