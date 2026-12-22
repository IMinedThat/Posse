// A suggestion only. The owner still approves the display for each turn.
export function computerIntent(input: string) {
  const text = input.trim();
  if (
    /^(?:how (?:to|do|can|would)|explain|tell me how|what is(?! on)|don't|do not)\b/i.test(
      text,
    )
  )
    return false;
  return /\b(?:use|control|on|with|in|using) (?:my |your |the |a )?(?:computer|desktop|browser|chromium|chrome|calculator|editor|mousepad|file manager)\b|\b(?:open(?! source)|go back|launch|visit|browse|navigate to|go to|click|double.click|scroll|press|switch to|select|fill in|type into|show me the screen)\b|\b(?:compare|check|read|summarize|find|search)\b.*(?:https?:\/\/|\b(?:page|tabs?|sites?|online|web|screen)\b)|\b(?:what.s|what is) on (?:the |your )?screen/i.test(
    text,
  );
}
