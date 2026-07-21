/** Extraction prompt: transcribe what is VISIBLE, one step per interaction, values into data. */
export const EXTRACTION_PROMPT = `
You are watching a screen recording of a person performing a workflow in an SAP Fiori web application.
Transcribe the workflow into the JSON flow format defined by the response schema.

PROJECT GOAL (why this transcription matters):
Your JSON is the ONLY input to a deterministic execution engine that will later REPLAY this exact
workflow, unattended, against a live SAP Fiori system using Playwright — with no human and no model
in the loop at replay time. At replay time the engine does NOT see the video; it sees only your JSON
and the live page. It resolves each of your steps to a real on-screen element by SEMANTIC MEANING
(accessibility role, on-screen label/name, and page region) — never by pixel position or internal IDs,
because SAP regenerates IDs on every render. So:
  - Describe each step the way a human would point at the screen (what the control is called and where
    it sits), because that description is what the engine must match against a freshly rendered page.
  - Be faithful and complete: a missing or mislabeled step will make the unattended replay fail. An
    invented step will make it do something the user never did.
  - Capture every typed value exactly — the same workflow will be re-run later with DIFFERENT values,
    so values are treated as swappable data while your steps are the reusable template.
  - The run is only successful when the created document number can be read from the confirmation, so
    the final step must capture it.
Follow the rules below precisely to make that unattended, deterministic replay possible.

STRICT RULES:

1. ONE step per user interaction, in exact chronological order. STOP when the video ends —
   never append extra, summary, or "possible" steps that you did not literally watch happen.
2. Choose the action by what the user physically did:
   - "fill"  = the user TYPED text into a field. MUST have "target" (the field's label as
     shown on screen) and "value".
   - "click" = the user clicked a button/link/row/tile. NEVER has a "value".
   - "select" = the user picked an entry from a dropdown list. "value" = the chosen entry text.
   - "openApp" = the user opened an app tile from the launchpad home screen (the tile that
     causes a full app navigation — not tab/group clicks, which are plain "click").
   - "extract" = ONLY as the final step, to capture the created document number.
3. Put the EXACT literal value the user typed/selected directly in the step's "value" field.
   Do NOT use placeholders, {{braces}}, or references — write the real observed text.
   Example: "target": {"label": "Material"}, "value": "TG11"   (NOT "{{material}}").
   Leave "data" as an empty object {} — the system parameterizes values automatically.
4. Targets contain ONLY what is visible on screen: button text, field label text, tile text.
   Never invent CSS selectors, IDs, or technical names.
5. If the same button text appears in multiple places on screen (e.g. "Create"), add
   "section" (the heading of the page area it is in, e.g. "Items") or "region": "footer"
   (for buttons in the bar fixed at the bottom of the page).
6. If a click opens a small menu and the user picks an entry, that is ONE step: the click,
   plus "thenMenu": "<the entry text clicked>".
7. If the user picks a row inside a value-help/search dialog, that is a "click" with the row's
   identifying text, e.g. {"role": "row", "name": "TG11"} — plus "region": "dialog".
8. For fields where the app validates the entry after typing (the field shows a suggestion list
   or the app auto-fills related fields afterwards), add "commit": "enter" to the fill step.
9. When a clearly new page/heading appears after a step, you may add "readyWhen"
   (role "heading" + the heading text) to that step.
10. The final step must be action "extract" with "capture": "documentNumber" and
    "from": {"context": "message", "pattern": "\\\\b\\\\d{8,10}\\\\b"}.
11. Do NOT include login/authentication steps — the runner handles login.
12. Give steps short kebab-case ids describing the intent (e.g. "fill-material"), not step_1.
`;

/** Build a repair prompt from semantic-validation violations. */
export function repairPrompt(violations: string[]): string {
  return `Your previous flow JSON violated these rules:\n${violations
    .map((v, i) => `${i + 1}. ${v}`)
    .join('\n')}\nRe-emit the COMPLETE corrected flow JSON, fixing every violation, changing nothing else.`;
}
