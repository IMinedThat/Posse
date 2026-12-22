// Only route standalone questions. Do not silently downgrade long, contextual or tool requests.
export function standalone(text: string) {
  const s = text.trim();
  return (
    s.length < 140 &&
    !/[\r\n`]/.test(s) &&
    /^(?:(?:hi|hello|hey|thanks|thank you)[.! ]*|(?:what is the capital of|who is|define|what does|translate into (?:english|french|spanish)|how many (?:days|hours|minutes) (?:in|are in)) [\p{L}\p{M}\d ',.-]{2,100}\??)$/iu.test(
      s,
    )
  );
}
