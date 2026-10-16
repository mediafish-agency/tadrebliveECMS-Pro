/**
 * R5 review: «تنزيل» saves the blob under a name whose extension is the SNIFFED type's — the same rule as the API's
 * Content-Disposition (safeFilename) — never the sender's own name. A guardian / stranger controls the file name Meta
 * reports: `invoice.bat` whose bytes start with `%PDF-` is stored as a PDF, and saving it as `invoice.bat` would hand
 * the staff a script (cmd runs the lines after the bad first one; mshta finds a <script> anywhere in a file).
 */
import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { downloadName } from './chat-media';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

describe('R5: the download name of an inbox file', () => {
  it('ends with the sniffed type\'s extension whatever the sender called it', () => {
    expect(downloadName({ id: 1, filename: 'invoice.bat', mime: 'application/pdf' })).toBe('invoice.pdf');
    expect(downloadName({ id: 2, filename: 'payload.hta', mime: 'image/jpeg' })).toBe('payload.jpg');
    expect(downloadName({ id: 3, filename: 'run.cmd', mime: 'text/plain' })).toBe('run.txt');
    expect(downloadName({ id: 4, filename: 'page.html', mime: 'application/pdf' })).toBe('page.pdf');
    expect(downloadName({ id: 5, filename: 'تقرير الشهر.docx', mime: DOCX })).toBe('تقرير الشهر.docx');
  });

  it('no path, no bidi override, no control or quote character; a name only from the id when nothing is left', () => {
    expect(downloadName({ id: 6, filename: 'photo‮gpj.exe', mime: 'image/jpeg' })).toBe('photogpj.jpg');
    expect(downloadName({ id: 7, filename: '..\\..\\Startup\\x.lnk', mime: 'application/pdf' })).toBe('x.pdf');
    expect(downloadName({ id: 8, filename: null, mime: 'audio/ogg' })).toBe('media-8.ogg');
    expect(downloadName({ id: 9, filename: '   ', mime: 'video/mp4' })).toBe('media-9.mp4');
    expect(downloadName({ id: 10, filename: 'x', mime: 'application/x-msdownload' })).toBe('x.bin');
  });
});
