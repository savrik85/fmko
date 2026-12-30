/** Rozdělí text článku na obyčejné a **tučné** části. Hvězdičky z něj zmizí. */
export function splitBold(text: string): Array<{ text: string; bold: boolean }> {
  return text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((part) => (
    /^\*\*[^*]+\*\*$/.test(part) ? { text: part.slice(2, -2), bold: true } : { text: part, bold: false }
  ));
}
