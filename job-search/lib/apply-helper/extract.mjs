// Adapted from the job-search web dashboard.
                                                   

                          
                                                                                 
                                                                                                                     
                
                    
                     
                     
                 
                                                                                                
                                                                                               
                      
  

                                                                                 

// Extract the application form's STRUCTURE (not pixels) and TAG each control with
// a stable `data-co-field` id on the LIVE page (which the session keeps open), so
// the later fill phase can locate each field deterministically. Generic DOM/a11y
// introspection — clean ATS (Ashby/Lever/Greenhouse) work well; Workday best-effort.
import { cleanUrl, hostOf } from "./url-guard.mjs";
export async function extractForm(ctx              )                         {
  const data = await ctx.evaluate(() => {
    const clean = (s                           ) => (s || "").replace(/\s+/g, " ").trim().slice(0, 160);
    const isUuid = (s        ) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s.trim());
    // generic placeholders that masquerade as labels (Ashby/react-select)
    const isGenericPh = (s        ) => /^(start typing|select\b|choose|search\b|type\b|--|please select|e\.?g\.?)/i.test(s.trim());
    // a usable label: not empty, not a UUID, not a generic placeholder
    const ok = (s                           ) => {
      const t = (s || "").trim();
      return t && !isUuid(t) && !isGenericPh(t) ? t : "";
    };
    // Pure label text: a wrapping <label>Gender<select>…</select></label> would
    // otherwise swallow all option text (Lever). Strip controls/options first.
    const pure = (node                )         => {
      if (!node) return "";
      const c = node.cloneNode(true)           ;
      c.querySelectorAll?.("input, select, textarea, option, button, [role=option], [class*='menu' i]").forEach((n) => n.remove());
      return clean(c.textContent);
    };

    // The field WRAPPER (Ashby `ashby-application-form-field-entry`, Greenhouse
    // `select__container`/`field`, generic `form-group`/`fieldset`) — deliberately
    // NOT a bare `div` (that matches the immediate parent and misses the real label
    // which lives one wrapper up).
    function fieldGroup(el         )                 {
      return el.closest(
        '[class*="field-entry" i], [class*="fieldEntry" i], [class*="form-group" i], [class*="question" i], [class*="field__" i], [class*="__field" i], fieldset, [class*="field" i]',
      );
    }

    function labelFor(el         )         {
      const aria = el.getAttribute("aria-label");
      if (ok(aria)) return aria ;
      const labelledby = el.getAttribute("aria-labelledby");
      if (labelledby) {
        const t = labelledby.split(/\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" ");
        if (ok(t)) return t;
      }
      const id = (el               ).id;
      if (id) {
        const l = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (l && ok(pure(l))) return pure(l);
      }
      const parentLabel = el.closest("label");
      if (parentLabel && ok(pure(parentLabel))) return pure(parentLabel);
      // the question title inside the field wrapper (handles Ashby's
      // `ashby-application-form-question-title`, Greenhouse `select__label`, etc.)
      const grp = fieldGroup(el);
      if (grp) {
        const lab = grp.querySelector(
          'label, legend, [class*="question-title" i], [class*="heading" i], [class*="label" i], [class*="title" i]',
        );
        if (lab && ok(pure(lab))) return pure(lab);
      }
      // walk up a few ancestors for a nearby label/heading
      let c                 = el.parentElement;
      for (let i = 0; i < 4 && c; i++, c = c.parentElement) {
        const lab = c.querySelector('label, legend, [class*="label" i], [class*="title" i], h3, h4, h5');
        if (lab && ok(pure(lab))) return pure(lab);
      }
      const ph = (el                    ).placeholder;
      if (ok(ph)) return ph;
      const name = (el                    ).name;
      return ok(name); // never a UUID/placeholder; "" → caller shows "Untitled"
    }

    // The QUESTION of a radio group — NOT the first option's label. Look for a
    // radiogroup/fieldset aria-label/legend, else the first label/heading in the
    // group's container that isn't one of the options.
    function groupLabel(firstRadio         , options          )         {
      const rg = firstRadio.closest("[role=radiogroup], fieldset");
      if (rg) {
        const al = rg.getAttribute("aria-label");
        if (al) return al;
        const lb = rg.getAttribute("aria-labelledby");
        if (lb) {
          const t = lb.split(/\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" ");
          if (t.trim()) return t;
        }
        const legend = rg.querySelector("legend");
        if (legend?.textContent?.trim()) return legend.textContent;
      }
      const optSet = new Set(options.map((o) => o.toLowerCase()));
      const container = fieldGroup(firstRadio) || firstRadio.parentElement?.parentElement || firstRadio.parentElement;
      if (container) {
        const cands = container.querySelectorAll(
          'label, legend, h1, h2, h3, h4, h5, h6, [class*="question-title" i], [class*="heading" i], [class*="label" i], [class*="title" i], [class*="question" i]',
        );
        for (const c of Array.from(cands)) {
          const t = pure(c);
          if (t && t.length > 2 && t.length < 160 && !optSet.has(t.toLowerCase()) && !isUuid(t) && !isGenericPh(t)) return t;
        }
      }
      return "";
    }

    // ---- what a person can see ----
    // hideState: "hard" = display none, hidden attribute, hidden parent, visibility hidden;
    // "visual" = opacity 0, a tiny box, off screen or clipped; "ok" = a person can see it.
    const hideState = (el         )         => {
      for (let n                 = el; n && n.nodeType === 1; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.display === "none" || n.hidden || n.hasAttribute("inert")) return "hard";
        if (n === el && (cs.visibility === "hidden" || cs.visibility === "collapse")) return "hard";
        if (n !== el && n !== document.body && n !== document.documentElement && cs.overflow !== "visible") {
          const pr = n.getBoundingClientRect();
          if (pr.width < 4 || pr.height < 4) return "hard";
        }
      }
      let visual = false;
      for (let n                 = el; n && n.nodeType === 1; n = n.parentElement) if (parseFloat(getComputedStyle(n).opacity) === 0) visual = true;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) visual = true;
      if (/rect\(\s*0(px)?[ ,]+0(px)?[ ,]+0(px)?[ ,]+0(px)?\s*\)/.test(cs.clip) || /inset\(\s*(50|100)%/.test(cs.clipPath)) visual = true;
      if (r.right + window.scrollX <= 0 || r.bottom + window.scrollY <= 0 || r.left > window.innerWidth + 5000) visual = true;
      return visual ? "visual" : "ok";
    };
    const labelSeen = (el         )          => {
      const ls = new Set                 (Array.from(((el                    ).labels || []) ));
      const c = el.closest("label");
      if (c) ls.add(c);
      if (el.id) document.querySelectorAll(`label[for="${CSS.escape(el.id)}"]`).forEach((l) => ls.add(l));
      for (const l of ls) {
        if (hideState(l) !== "ok") continue;
        const r = l.getBoundingClientRect();
        if (r.width >= 4 && r.height >= 4) return true;
      }
      return false;
    };
    // Many sites hide the real file input, checkbox, radio or select behind a styled label or wrapper: those stay when the label or wrapper can be seen.
    const shown = (el         , tag        , itype        , isCombobox         )          => {
      const st = hideState(el);
      if (isCombobox && st !== "hard") {
        const box = el.closest('[class*="select__control" i]') || el.parentElement;
        return !box || hideState(box) === "ok";
      }
      if (st === "ok") return true;
      if (!(tag === "select" || ["file", "checkbox", "radio"].includes(itype))) return false;
      if (labelSeen(el)) return true;
      if (st === "visual") {
        const p = el.parentElement;
        if (p && hideState(p) === "ok") {
          const pr = p.getBoundingClientRect();
          if (pr.width >= 16 && pr.height >= 16) return true;
        }
      }
      return false;
    };
    const guard = (window                  ).__coGuard;
    // A password box now or ever, an autocomplete password/username/code, or a password/code label: never read, never filled.
    const secret = (el         )          => {
      if (guard && typeof guard.sensitive === "function") return guard.sensitive(el);
      return (el                    ).type === "password";
    };

    const fields                                 = [];
    const skipped = [];
    const seenRadio = new Set        ();
    // an earlier read may have tagged fields that are now hidden: start clean so an id points at one field only
    document.querySelectorAll("[data-co-field]").forEach((n) => { n.removeAttribute("data-co-field"); n.removeAttribute("data-co-option"); });
    const els = Array.from(document.querySelectorAll("input, textarea, select"));
    let n = 0;

    for (const el of els) {
      const tag = el.tagName.toLowerCase();
      const itype = ((el                    ).type || "").toLowerCase();
      if (tag === "input" && ["hidden", "submit", "button", "image", "reset"].includes(itype)) continue;
      // Never touched: a password or sign-in code is typed by the person only.
      if (secret(el)) {
        skipped.push({ label: clean(labelFor(el)) || "Password", reason: "password", visible: hideState(el) === "ok" });
        continue;
      }
      const isComboboxEl = el.getAttribute("role") === "combobox";
      if (!shown(el, tag, itype, isComboboxEl)) continue;
      // skip ATS "autofill from resume / parse my CV" helper widgets (Ashby) — these
      // are convenience uploaders, not real application fields.
      if ((el           ).closest('[class*="autofill" i]')) continue;

      // react-select widgets render an extra internal/autosize <input> next to the
      // real role=combobox input. Keep ONLY the combobox; drop the dummy (it's the
      // "Untitled field" noise). The combobox carries the question's aria label.
      const inReactSelect = (el           ).closest('[class*="select__"], .select-shell');
      const isCombobox = el.getAttribute("role") === "combobox";
      if (inReactSelect && tag === "input" && !isCombobox) continue;

      const required = (el                    ).required || el.getAttribute("aria-required") === "true";
      const nativeId = (el               ).id || undefined;
      const nativeName = (el                    ).name || undefined;
      const fid = `co${n++}`;

      if (isCombobox) {
        el.setAttribute("data-co-field", fid);
        fields.push({ id: fid, type: "select", combobox: true, label: clean(labelFor(el)), required, options: [], nativeId, nativeName });
        continue;
      }

      if (itype === "radio") {
        const name = (el                    ).name;
        if (name && seenRadio.has(name)) {
          n--;
          continue;
        }
        if (name) seenRadio.add(name);
        const group = Array.from(document.querySelectorAll(`input[type=radio][name="${CSS.escape(name)}"]`)).filter((r) => !secret(r) && shown(r, "input", "radio", false));
        const options = group.map((r) => clean(labelFor(r) || (r                    ).value)).filter(Boolean);
        group.forEach((r, i) => {
          r.setAttribute("data-co-field", fid);
          r.setAttribute("data-co-option", options[i] ?? String(i));
        });
        fields.push({ id: fid, type: "radio", label: clean(groupLabel(el, options)) || name, required, options });
        continue;
      }

      el.setAttribute("data-co-field", fid);

      if (tag === "select") {
        const options = Array.from((el                     ).options).map((o) => clean(o.textContent)).filter((o) => o && !/^(select|choose|--)/i.test(o));
        fields.push({ id: fid, type: "select", label: clean(labelFor(el)), required, options, nativeId, nativeName });
        continue;
      }
      const type = tag === "textarea" ? "textarea" : ["email", "tel", "url", "number", "date", "checkbox", "file"].includes(itype) ? itype : "text";
      const ml = (el                    ).maxLength;
      fields.push({
        id: fid,
        type,
        label: clean(labelFor(el)),
        required,
        maxLength: ml && ml > 0 ? ml : undefined,
        nativeId,
        nativeName,
      });
    }
    return { title: document.title, fields, skipped, signIn: skipped.some((k) => k.visible) };
  });

  // "Email*Required" or "Name (required)": the mark is not part of the question, it says the field is required.
  for (const f of data.fields) {
    const m = /^(.*?\S)\s*(?:\*\s*(?:required|erforderlich|pflichtfeld)?|\((?:required|erforderlich|pflichtfeld)\))$/i.exec(f.label || "");
    if (m) { f.label = m[1]; f.required = true; }
  }
  const shownUrl = cleanUrl(ctx.url());
  return { title: data.title, url: shownUrl, host: hostOf(shownUrl), skipped: data.skipped.map((k) => ({ label: k.label, reason: k.reason })), signIn: data.signIn, fields: data.fields                 };
}
