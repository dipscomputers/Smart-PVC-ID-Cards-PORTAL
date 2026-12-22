import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

export const PDF_WORKER_SRC = pdfWorker;

if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;
}

export function ensurePdfWorker(): void {
  if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions && pdfjsLib.GlobalWorkerOptions.workerSrc !== pdfWorker) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;
  }
}

export async function getPdfJs() {
  ensurePdfWorker();
  return pdfjsLib;
}
