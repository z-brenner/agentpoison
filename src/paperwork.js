// Text to send alongside a protected copy. A notice inside a file binds no
// one; a disclosed notice plus a protective order clause is what a court can
// enforce, and saying openly that copies are traceable is what deters.

const list = (items) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

export function coverNote({ recipient, files }) {
  const what = files.length ? list(files) : 'the enclosed documents';
  const to = recipient ? ` to ${recipient}` : '';
  return (
    `Enclosed ${files.length > 1 ? 'are' : 'is'} ${what}. Each copy sent${to} carries a ` +
    'printed notice and an embedded copy identifier so that unauthorized redistribution can be ' +
    'traced. An editable copy is available on request. We do not consent to these materials being uploaded ' +
    'to any publicly available or consumer generative AI service that retains, trains on, or ' +
    'discloses inputs. We propose adding an AI-use provision to the stipulated protective order ' +
    'and would welcome your position. Nothing here limits your use of these materials as ' +
    'permitted by the applicable rules or any order of the court.'
  );
}

export const PROTECTIVE_ORDER_CLAUSE =
  'AI Tools. A Receiving Party shall not upload, input, or otherwise provide any Discovery ' +
  'Material designated CONFIDENTIAL or higher to any publicly available or consumer generative ' +
  'AI platform. A Receiving Party may use an AI tool with such material only if the provider is ' +
  'contractually prohibited from (1) storing inputs beyond the session or using them to train or ' +
  'improve any model; (2) disclosing inputs to any third party except as essential to deliver the ' +
  'service; and (3) retaining inputs after the Receiving Party requests deletion. The Receiving ' +
  'Party shall keep written documentation of these terms and produce it on request. At the ' +
  'conclusion of the litigation, all such material shall be deleted from any AI tool and its logs, ' +
  'and deletion certified. Absent written consent, no Producing Party’s material may be used to ' +
  'train or fine-tune any model.';
