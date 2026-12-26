import { isAddress } from "../controller/app-actions.ts";
import { target } from "../controller/mail-format.ts";

// Where a link goes, from what someone typed: a web address, with or without
// https, or an email address. Nothing if it is neither.
export function linkTo(text: string) {
  const to = text.trim();
  if (isAddress(to)) return target("mailto:" + to);
  if (/^mailto:/i.test(to))
    return isAddress(to.slice(7)) ? target(to) : undefined;
  if (/^https?:\/\//i.test(to)) return target(to);
  return /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}-]*[\p{L}\p{N}\p{M}])?\.)+\p{L}[\p{L}\p{M}\d-]+(?::\d+)?(?:[/?#]\S*)?$/u.test(
    to,
  )
    ? target("https://" + to)
    : undefined;
}
