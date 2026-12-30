import { splitBold } from "@/lib/bold-text";

/** Text článku, ve kterém redakce píše důležitá slova **tučně**. */
export function BoldText({ text }: { text: string }) {
  return (
    <>
      {splitBold(text).map((part, i) => (
        part.bold ? <strong key={i} className="font-heading font-bold text-ink">{part.text}</strong> : part.text
      ))}
    </>
  );
}
