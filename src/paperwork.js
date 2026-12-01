// Text to send alongside a protected copy. A notice inside a file binds no
// one. What deters is the recipient knowing the copy is traceable to them and
// that permission is withheld; what binds is a protective order. Every line
// here is meant to be true as written: it claims no automatic detection, no
// illegality, and no sanctions precedent. See docs/research-2026-12-friction.md.

const list = (items) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

export function coverNote({ recipient, files, password }) {
  const what = files.length ? list(files) : 'the enclosed documents';
  const plural = files.length > 1;
  const marked = recipient
    ? `${plural ? 'Each copy was' : 'This copy was'} prepared for ${recipient} and is individually marked, so it can be traced back to you if it is shared.`
    : `${plural ? 'Each copy is' : 'This copy is'} individually marked, so it can be traced back to its recipient if it is shared.`;
  const lines = [
    `Enclosed ${plural ? 'are' : 'is'} ${what}. ${marked}`,
    'We do not consent to these materials, or their contents, being uploaded to any AI service, ' +
      'such as ChatGPT, Claude, Gemini, or Copilot. Those services require users to have permission ' +
      'to submit the content they upload, and we are not giving that permission.',
  ];
  if (password) {
    lines.push(`The ${plural ? 'files open' : 'file opens'} with a password, which we are sending separately.`);
  }
  lines.push(
    'An editable copy is available on request, and we propose adding an AI-use provision to the ' +
      'protective order. Please let us know promptly if you cannot honor this request. Nothing here ' +
      'limits your use of these materials as permitted by the applicable rules or any order of the court.',
  );
  return lines.join('\n\n');
}

export function passwordMessage({ files, password }) {
  const what = files.length ? list(files) : 'the documents I just sent';
  return `The password to open ${what} is: ${password}`;
}

// Modeled on provisions courts entered in 2026 (Morgan v. V2X, D. Colo.;
// ANR Pipeline v. B&B Metal, E.D. Wis.): AI use only under terms that bar
// training, retention, and disclosure. A blanket ban is less likely to be entered.
export const PROTECTIVE_ORDER_CLAUSE =
  'AI Tools. A Receiving Party shall not upload, input, or otherwise provide any Discovery ' +
  'Material designated CONFIDENTIAL or higher to any publicly available or consumer generative ' +
  'AI platform. A Receiving Party may use an AI tool with such material only if the provider is ' +
  'contractually prohibited from (1) using inputs to train or improve any model; (2) retaining ' +
  'inputs beyond the needs of this matter; and (3) disclosing inputs to any third party except as ' +
  'essential to deliver the service; and the provider permits deletion on request. The Receiving ' +
  'Party shall keep written documentation of these terms, identify on request each AI tool used ' +
  'with such material, and at the conclusion of the litigation delete all such material from any ' +
  'AI tool and its logs and certify the deletion.';
