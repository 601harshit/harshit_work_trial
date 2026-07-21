/**
 * The contract between video-understanding (extract/) and execution (engine/).
 * Both sides depend on this file and nothing else from each other.
 *
 * Targets are SEMANTIC ONLY — what a human saw on screen. Selectors are
 * unrepresentable by construction: there is no field for them.
 */
import { z } from 'zod';

export const ACTIONS = ['openApp', 'click', 'fill', 'select', 'press', 'extract'] as const;

export const TargetSchema = z
  .object({
    /** ARIA role: button, textbox, heading, menuitem, link… */
    role: z.string().optional(),
    /** Accessible name (for role queries) — the text a human saw */
    name: z.string().optional(),
    /** Associated field label (for form inputs) */
    label: z.string().optional(),
    /** Raw visible text (launchpad tiles, links) */
    text: z.string().optional(),
    /** Disambiguation: the object-page section the element sits in (e.g. "Items") */
    section: z.string().optional(),
    /** Disambiguation: page region */
    region: z.enum(['footer', 'header', 'dialog']).optional(),
  })
  .refine((t) => t.role || t.name || t.label || t.text, {
    message: 'target must carry at least one semantic key (role/name/label/text)',
  });

export const StepSchema = z.object({
  /** Stable handle for logs and failure reports */
  id: z.string(),
  action: z.enum(ACTIONS),
  target: TargetSchema.optional(),
  /** Literal value or {{key}} reference into the dataset */
  value: z.string().optional(),
  /** Fiori idiom: value-help fields validate on Enter; some commit on blur */
  commit: z.enum(['enter', 'blur']).optional(),
  /** Fiori idiom: menu-buttons open a menu — pick this entry after clicking */
  thenMenu: z.string().optional(),
  /** Post-condition: element that must be visible before the next step */
  readyWhen: TargetSchema.optional(),
  /** extract only: name under which the captured value is reported */
  capture: z.string().optional(),
  /** extract only: where + what to capture */
  from: z
    .object({
      context: z.enum(['message', 'title', 'page']).default('message'),
      pattern: z.string(),
    })
    .optional(),
});

export const FlowSchema = z.object({
  flow: z.string(),
  description: z.string().optional(),
  /** Values observed in the video — the default dataset. Swappable per run. */
  data: z.record(z.string(), z.string()),
  steps: z.array(StepSchema).min(1),
});

export type Target = z.infer<typeof TargetSchema>;
export type Step = z.infer<typeof StepSchema>;
export type Flow = z.infer<typeof FlowSchema>;

export function parseFlow(json: unknown): Flow {
  return FlowSchema.parse(json);
}
