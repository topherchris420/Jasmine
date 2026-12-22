/**
 * Writes the fictional handbook used by the SOP Answer Desk sample as a real PDF, so the sample exercises the same
 * page extraction as a customer's file. Every name in it is invented.
 *
 *   node scripts/build-sample-handbook.ts
 */
import { writeFile } from 'node:fs/promises';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';

type Block = { h: string } | { p: string };
const PAGES: Block[][] = [
  [
    { h: 'Welcome to Tallow & Reed' },
    { p: 'This handbook is a fictional document made for the Jasmine sample. Tallow & Reed is not a real shop, and none of these rules apply to a real job.' },
    { h: 'Your first week' },
    { p: 'On your first day, ask for the shop manager at the front counter. They will give you a door code, a locker and an apron.' },
    { p: 'You will work beside a shift lead for your first five shifts. You can run a register on your own after your shift lead has signed your training card.' },
    { h: 'Schedules' },
    { p: 'The schedule for the next two weeks is posted every Thursday by noon. To swap a shift, agree it with a coworker and tell your shift lead before the shift starts.' },
  ],
  [
    { h: 'Sick days' },
    { p: 'If you are sick, call your shift lead at least two hours before your shift starts. Do not send a text message or an email. If your shift lead does not answer, call the shop manager.' },
    { p: 'You need a doctor\u2019s note if you are away for more than three days in a row. Bring it on the day you come back.' },
    { h: 'Vacation' },
    { p: 'Full-time staff earn 15 days of paid vacation each year. Ask for vacation at least three weeks ahead, in writing, and wait for the shop manager to approve it before you book travel.' },
    { p: 'Up to five unused days carry over into the next year. They expire on March 31.' },
  ],
  [
    { h: 'Pay' },
    { p: 'Pay day is every second Friday. If your pay looks wrong, tell the shop manager before the next pay day.' },
    { h: 'Expenses' },
    { p: 'If you buy something for the shop with your own money, submit your expense claim within 30 days of the purchase. Attach the receipt. Claims without a receipt are not paid.' },
    { h: 'Staff discount' },
    { p: 'Staff get 20% off most items. The discount is for you and people in your household. Another person must ring up your purchase.' },
  ],
  [
    { h: 'Accidents and injuries' },
    { p: 'If someone is badly hurt, call emergency services first. Then tell the shift lead.' },
    { p: 'Report every injury to your shift lead before the end of your shift, even if it seems small. The shift lead fills in the incident form with you.' },
    { h: 'Phones' },
    { p: 'Keep your phone in your locker while you are on the shop floor. You can use it on breaks and in the staff room.' },
    { h: 'Ladders' },
    { p: 'Finish ladder training before you use a ladder taller than two steps. A coworker must hold any ladder that is not attached to a shelf.' },
  ],
];

const pdf = await PDFDocument.create();
const stamp = new Date('2026-01-01T00:00:00Z');
pdf.setTitle('Tallow & Reed employee handbook (fictional sample)');
pdf.setCreationDate(stamp);
pdf.setModificationDate(stamp);
const regular = await pdf.embedFont(StandardFonts.Helvetica);
const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
const WIDTH = 612;
const MARGIN = 72;

PAGES.forEach((blocks, index) => {
  const page = pdf.addPage([WIDTH, 792]);
  let y = 792 - 84;
  for (const block of blocks) {
    const heading = 'h' in block;
    const font = heading ? bold : regular;
    const size = heading ? 17 : 12;
    const words = (heading ? block.h : block.p).split(' ');
    const lines: string[] = [];
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > WIDTH - MARGIN * 2 && line) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
    if (heading) y -= 14;
    for (const text of lines) {
      page.drawText(text, { x: MARGIN, y, size, font, color: rgb(0.09, 0.16, 0.18) });
      y -= size * 1.5;
    }
    y -= heading ? 2 : 10;
  }
  page.drawText(`Tallow & Reed employee handbook. Fictional sample. Page ${index + 1} of ${PAGES.length}`, { x: MARGIN, y: 44, size: 9, font: regular, color: rgb(0.36, 0.44, 0.47) });
});

const out = new URL('../public/sample/employee-handbook.pdf', import.meta.url);
await writeFile(out, await pdf.save({ useObjectStreams: false }));
console.log(`Wrote ${out.pathname}`);
