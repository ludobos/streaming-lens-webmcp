// site/js/webmcp/tools/lead.js — l'intake du site : inscription + teaser.
//
// L'outil ne reparle pas le protocole du gate : il appelle l'API publique de
// js/teaser-gate.js (window.SLTeaserGate), qui reste le seul propriétaire de
// l'enregistrement, du token HMAC et de la mise à jour des liens.
//
// Écart assumé vs le plan approuvé : pas de variante `report: 'none'`
// (inscription newsletter seule). /teaser/register écrit `interest: 'teaser'`
// en dur et retombe sur `report_interest: 'verticals'` quand rien n'est fourni —
// un abonné newsletter y serait mal étiqueté. La newsletter garde son propre
// tunnel ; l'outil pointe dessus via `more.newsletter`.

import { defineTool } from '../vendor/nekuda-webmcp-sdk.js';
import { MORE, measured } from '../config.js';

const REPORTS = { 'vi-2026': 'Vertical Invasion 2026', 'africa-2026': 'Africa Streaming 2026' };

function gate() {
  const api = window.SLTeaserGate;
  if (!api || typeof api.registerLead !== 'function') {
    throw new Error('teaser gate unavailable on this page (js/teaser-gate.js not loaded)');
  }
  return api;
}

export const requestReportTeaser = defineTool({
  stableKey: 'lead.teaser_request',
  name: 'request_report_teaser',
  title: 'Get a report teaser',
  description:
    "Register a visitor's email to receive the free teaser of a Streaming Lens report — 'vi-2026' for Vertical " +
    "Invasion 2026 (micro-drama / vertical drama), 'africa-2026' for Africa Streaming 2026 (African OTT). This " +
    'stores the email, sends an email, and adds the visitor to the mailing list — ask the visitor and pass their ' +
    'explicit consent before calling it. Returns the signed download URL for the teaser PDF and fills the page\'s ' +
    'own email gate so the visitor sees what was submitted.',
  inputSchema: {
    type: 'object',
    properties: {
      // `format` est annotatif en JSON Schema, mais c'est ce que lisent les
      // agents et les scanners : sans lui, la validation passe pour « lache ».
      // Le pattern, lui, est verifie a l'execution dans le handler.
      email: {
        type: 'string',
        format: 'email',
        pattern: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$',
        minLength: 6,
        maxLength: 254,
        description: "The visitor's email address.",
      },
      report: {
        type: 'string',
        enum: ['vi-2026', 'africa-2026'],
        default: 'vi-2026',
        description: 'Which teaser to send.',
      },
      consent: {
        type: 'boolean',
        description: 'Must be true, and must reflect consent the visitor actually gave for this email to be stored and used.',
      },
      lang: { type: 'string', enum: ['en', 'fr'], default: 'en', description: 'Language of the teaser PDF.' },
    },
    required: ['email', 'consent'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false },
  // intent 'act' et pas 'transact' : ca engage une adresse, pas de l'argent.
  intent: 'act',
  source: 'merchant_authored',
  version: 'v1',
  execute: measured('request_report_teaser', async ({ email, report, consent, lang }) => {
    if (consent !== true) {
      throw new Error('consent must be true — ask the visitor before submitting their email');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''))) {
      throw new Error(`invalid email: ${email}`);
    }
    const which = report || 'vi-2026';
    if (!REPORTS[which]) throw new Error(`unknown report: ${which}`);
    const language = lang === 'fr' ? 'fr' : 'en';

    const api = gate();
    const { token, error } = await api.registerLead(email, which, 'webmcp');
    if (!token) throw new Error(error || `registration failed for ${which}`);

    const variant = `teaser_${language}`;
    api.markSigned(which, email, token);
    api.refreshLinks(which, variant, email, token);
    const url = api.signedDownloadUrl(which, variant, email, token);

    return {
      subscribed: true,
      email,
      report: which,
      report_title: REPORTS[which],
      download_url: url,
      message:
        'Registered. The signed download URL is valid for this email — open it to get the teaser PDF. ' +
        "The page's own download links now point to it.",
      more: MORE,
    };
  }),
});
