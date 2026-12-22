import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addsPermission, disagree, dropsNegation, goesBeyond, judge, locateQuote, locationOf, possibleConflict, sentences, unsupportedFigures, unwrapLines, type Passage } from '../src/service/evidence.ts';
import { extractDocument } from '../src/vector/extract.ts';

const passage = (id: string, text: string, title = 'Employee handbook', label = 'Page 2'): Passage => ({ id, documentId: title, title, text, location: { label } });
const SICK = passage('a', 'If you are sick, call your shift lead at least two hours before your shift starts. Do not send a text message or an email.');
const CLAIM_30 = passage('b', 'Submit your expense claim within 30 days of the purchase. Attach the receipt.', 'Employee handbook', 'Page 3');
const CLAIM_14 = passage('c', 'If you paid with your own money, submit your expense claim within 14 days of the purchase.', 'Purchasing guide', 'Claiming money back');

describe('quotes', () => {
  it('are exact slices of their passage', () => {
    const text = 'Bring a doctor’s note — on the day you come back.';
    const at = locateQuote(text, "bring a doctor's note - on the day")!;
    expect(text.slice(at.start, at.end)).toBe(text);
  });

  it('are widened to the whole sentence, so a “not” cannot be cut off', () => {
    const result = judge({ outcome: 'answered', quotes: [{ passage: 1, quote: 'send a text message or an email' }], answer: 'Send a text message or an email.' }, [SICK]);
    expect(result.citations[0]!.quote).toBe('Do not send a text message or an email.');
    expect(result.wording).toBe('source');
    expect(result.answer).toContain('Do not send');
  });

  it('that are not in any passage are dropped, and an answer without a quote is not shown', () => {
    const result = judge({ outcome: 'answered', quotes: [{ passage: 1, quote: 'Full-time staff get 12 weeks of parental leave.' }], answer: 'You get 12 weeks.' }, [SICK]);
    expect(result).toMatchObject({ outcome: 'not_found', reason: 'unverified', answer: '', citations: [], rejectedQuotes: 1 });
  });

  it('copied under the wrong number are cited to the passage they are really in', () => {
    const result = judge({ outcome: 'answered', quotes: [{ passage: 1, quote: 'Attach the receipt.' }], answer: 'Attach the receipt.' }, [SICK, CLAIM_30]);
    expect(result.citations[0]).toMatchObject({ passageId: 'b', location: { label: 'Page 3' } });
  });

  it('must match whole words and be long enough to mean something', () => {
    expect(locateQuote('Unlock the front doors at 9:00.', 'lock the front doors')).toBeUndefined();
    expect(locateQuote(SICK.text, 'call')).toBeUndefined();
  });

  it('leave out the heading above the sentence', () => {
    const text = 'Sick days\nIf you are sick, call your shift lead.';
    const at = locateQuote(text, text)!;
    expect(text.slice(at.start, at.end)).toBe('If you are sick, call your shift lead.');
  });

  it('that add nothing to the answer are not presented as evidence for it', () => {
    const phone = passage('p', 'Keep your phone in your locker while you are on the shop floor.', 'Employee handbook', 'Page 4');
    const result = judge({ outcome: 'answered', quotes: [{ passage: 2, quote: phone.text }, { passage: 1, quote: 'call your shift lead at least two hours before your shift starts' }], answer: 'Call your shift lead at least two hours before your shift.' }, [SICK, phone]);
    expect(result.citations.map((c) => c.passageId)).toEqual(['a']);
  });
});

describe('answers', () => {
  const quotes = [{ passage: 1, quote: 'Submit your expense claim within 30 days of the purchase.' }];

  it('fall back to the source when they state a figure it does not', () => {
    expect(unsupportedFigures('You have 45 days.', [CLAIM_30.text])).toEqual([{ value: '45', unit: 'day' }]);
    expect(judge({ outcome: 'answered', quotes, answer: 'You have 45 days to claim.' }, [CLAIM_30])).toMatchObject({ outcome: 'answered', wording: 'source', answer: 'Submit your expense claim within 30 days of the purchase.' });
  });

  it('keep the model’s wording when it says what the source says', () => {
    expect(judge({ outcome: 'answered', quotes, answer: 'Submit your claim within thirty days of buying something.' }, [CLAIM_30])).toMatchObject({ wording: 'model', answer: 'Submit your claim within thirty days of buying something.' });
  });

  it('do not open with a verdict no document gave', () => {
    const phone = passage('p', 'Keep your phone in your locker while you are on the shop floor.');
    expect(judge({ outcome: 'answered', quotes: [{ passage: 1, quote: phone.text }], answer: 'Yes, keep your phone in your locker while on the shop floor.' }, [phone]).answer).toBe('Keep your phone in your locker while on the shop floor.');
  });

  it('are replaced when they permit what a quote forbids or wander off the quotes', () => {
    expect(dropsNegation('You can send a text message.', [SICK.text])).toBe(true);
    expect(dropsNegation('Call; do not send a text message.', [SICK.text])).toBe(false);
    const phone = ['Keep your phone in your locker while you are on the shop floor. You can use it on breaks and in the staff room.'];
    expect(addsPermission('You may use your phone on the shop floor as long as it stays in your locker.', phone)).toBe(true);
    expect(addsPermission('Keep your phone in your locker on the shop floor; you can use it on breaks and in the staff room.', phone)).toBe(false);
    expect(goesBeyond('If the alarm sounds, leave the building and telephone the police.', [SICK.text])).toBe(true);
  });
});

describe('steps', () => {
  const closing = passage('s', 'The closing lead is the last person out. Do these in order.\n\n- Lock the front doors at 18:00.\n- Count the till back to $150.\n- Set the alarm at the panel.', 'Checklist', 'Closing the shop');
  it('are shown whole and as written, even when the model quoted only some of them', () => {
    const result = judge({ outcome: 'answered', quotes: [{ passage: 1, quote: 'Lock the front doors at 18:00.' }, { passage: 1, quote: 'Set the alarm at the panel.' }], answer: 'Lock the doors and set the alarm.' }, [closing], 'How do I close the shop?');
    expect(result).toMatchObject({ outcome: 'answered', wording: 'source', answer: closing.text });
    expect(result.citations).toHaveLength(1);
  });
  it('are not needed for a question about one of them', () => {
    expect(judge({ outcome: 'answered', quotes: [{ passage: 1, quote: 'Lock the front doors at 18:00.' }], answer: 'Lock the front doors at 18:00.' }, [closing], 'When do the doors get locked?').citations[0]!.quote).toBe('- Lock the front doors at 18:00.');
  });
});

describe('conflicts', () => {
  it('are reported from the figures even when the model quoted one side and called it answered', () => {
    const result = judge({ outcome: 'answered', quotes: [{ passage: 1, quote: 'Submit your expense claim within 30 days' }], answer: 'Within 30 days.' }, [CLAIM_30, CLAIM_14]);
    expect(result).toMatchObject({ outcome: 'conflict', reason: 'different_figures', answer: '' });
    expect(result.citations.map((c) => c.title)).toEqual(['Employee handbook', 'Purchasing guide']);
  });

  it('are not made of figures about different things', () => {
    expect(disagree('Full-time staff earn 15 days of paid vacation each year.', 'Submit your expense claim within 30 days of the purchase.')).toBe(false);
    expect(disagree('Submit your expense claim within 30 days.', 'Submit your expense claim within thirty days.')).toBe(false);
  });

  it('without figures need a second reading to confirm them', () => {
    const passages = [passage('x', 'Leave the back door key in the safe after closing.', 'Checklist', 'Closing'), passage('y', 'Take the back door key home with you after closing.', 'Handbook', 'Page 1')];
    const claim = { outcome: 'conflict', quotes: [{ passage: 1, quote: passages[0]!.text }, { passage: 2, quote: passages[1]!.text }], answer: '' };
    expect(possibleConflict(claim, passages)?.map((c) => c.passageId)).toEqual(['x', 'y']);
    expect(judge(claim, passages, 'Where does the key go?', true)).toMatchObject({ outcome: 'conflict', reason: 'model_reported_conflict' });
    expect(judge(claim, passages, 'Where does the key go?', false)).toMatchObject({ outcome: 'answered', wording: 'source' });
  });
});

describe('references', () => {
  it('say only what the file recorded', () => {
    expect(locationOf({ source: 'a.pdf', page: 2, unit: 'page' })?.label).toBe('Page 2');
    expect(locationOf({ source: 'a.pptx', page: 3 })?.label).toBe('Slide 3');
    expect(locationOf({ source: 'a.md', section: 'Closing the shop' })?.label).toBe('Closing the shop');
    expect(locationOf({ source: 'a.docx', page: 4 })).toBeNull();
    expect(locationOf({ source: 'a.txt' })).toBeNull();
  });
});

describe('reading', () => {
  it('joins lines a PDF wrapped without moving any character', () => {
    const text = 'If you are sick, call your shift lead at least two hours before your\nshift starts.\n- Lock up';
    const joined = unwrapLines(text);
    expect(joined).toHaveLength(text.length);
    expect(joined).toContain('before your shift starts.');
    expect(joined).toContain('\n- Lock up');
    expect(sentences('Call at 9 a.m. on Monday. Then wait.').map((s) => s.text)).toEqual(['Call at 9 a.m. on Monday.', 'Then wait.']);
  });

  it('keeps curly quotes and dashes from a PDF font that has no Unicode map', () => {
    const { pages } = extractDocument(readFileSync(new URL('../public/sample/employee-handbook.pdf', import.meta.url)), { filename: 'employee-handbook.pdf' });
    expect(pages).toHaveLength(4);
    expect(pages[1]).toContain('doctor’s note');
  });
});

describe('text a PDF wrapped', () => {
  it('is joined back into sentences without swallowing the next title', () => {
    const page = 'If you buy something for the shop, submit your expense claim\nwithin 30 days. Claims without a receipt are not ever paid.\nStaff discount\nStaff get 20% off most items.';
    expect(unwrapLines(page)).toBe('If you buy something for the shop, submit your expense claim within 30 days. Claims without a receipt are not ever paid.\nStaff discount\nStaff get 20% off most items.');
  });
});
