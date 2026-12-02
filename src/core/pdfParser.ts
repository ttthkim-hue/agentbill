/**
 * Universal PDF text extraction for Node CLI and Browser using pdfjs-dist legacy build.
 * Extracts text items grouped cleanly by Y-line so OpenAI/Anthropic/AWS/GCP PDF statements parse reliably.
 */
export async function extractTextFromPdfBytes(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (typeof window !== 'undefined' && pdfjs.GlobalWorkerOptions) {
    const base = process.env.NEXT_PUBLIC_BASE_PATH || '';
    pdfjs.GlobalWorkerOptions.workerSrc = `${base}/pdf.worker.min.mjs`;
  }

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
    verbosity: 0,
  });

  const pdf = await loadingTask.promise;
  try {
    const pageTexts: string[] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const linesByY = new Map<number, { x: number; str: string }[]>();
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const transform = item.transform as number[];
        const x = transform[4] ?? 0;
        const y = Math.round((transform[5] ?? 0) / 3) * 3;
        const arr = linesByY.get(y) || [];
        arr.push({ x, str: item.str });
        linesByY.set(y, arr);
      }
      const sortedYs = [...linesByY.keys()].sort((a, b) => b - a);
      const lines = sortedYs.map((y) =>
        (linesByY.get(y) || [])
          .sort((a, b) => a.x - b.x)
          .map((c) => c.str)
          .join(' ')
      );
      pageTexts.push(lines.join('\n'));
    }
    return pageTexts.join('\n\n');
  } finally {
    await pdf.destroy();
  }
}
