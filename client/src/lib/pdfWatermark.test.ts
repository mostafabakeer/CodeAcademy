import { describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { addWatermarkToPDF, buildWatermarkedPDF, isAbortError } from './pdfWatermark';

async function makePdf(pageCount: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) doc.addPage([595, 842]);
  return doc.save();
}

const options = {
  // اسم عربي: يجب ألا يُفشل التوليد (خط Helvetica يقبل WinAnsi فقط).
  studentName: 'أحمد علي',
  studentPhone: '01012345678',
  grade: 'bac1',
};

describe('addWatermarkToPDF', () => {
  it('يضيف العلامة لكل صفحة ويبلّغ عن تقدّم الصفحات', async () => {
    const pdf = await makePdf(3);
    const pagesSeen: number[] = [];

    const output = await addWatermarkToPDF(new Uint8Array(pdf), options, {
      onProgress: (progress) => {
        if (progress.phase === 'watermark') pagesSeen.push(progress.page);
      },
    });

    expect(pagesSeen).toEqual([1, 2, 3]);
    const result = await PDFDocument.load(output);
    expect(result.getPageCount()).toBe(3);
  });

  it('يتوقف فوراً عند إلغاء الطلب', async () => {
    const pdf = await makePdf(2);
    const controller = new AbortController();
    controller.abort();

    await expect(
      addWatermarkToPDF(new Uint8Array(pdf), options, { signal: controller.signal }),
    ).rejects.toSatisfy(isAbortError);
  });

  it('يبلّغ عن نسبة تحميل حقيقية من content-length', async () => {
    const pdf = await makePdf(1);
    const half = Math.floor(pdf.length / 2);

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(pdf.slice(0, half));
        controller.enqueue(pdf.slice(half));
        controller.close();
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(stream, { headers: { 'content-length': String(pdf.length) } })),
    );

    try {
      const percents: number[] = [];
      const blob = await buildWatermarkedPDF('https://example.com/note.pdf', options, {
        onProgress: (progress) => {
          if (progress.phase === 'download' && progress.percent !== null) {
            percents.push(progress.percent);
          }
        },
      });

      expect(blob.type).toBe('application/pdf');
      expect(percents.length).toBeGreaterThan(0);
      expect(percents.at(-1)).toBe(100);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
