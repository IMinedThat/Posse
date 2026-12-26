export async function scoutTurns(request, origin) {
  const { code } = await (
    await request("/routines?conversation=scout", { op: "invite" })
  ).json();
  const phone = async (route, pass) =>
    (
      await fetch(origin + route, {
        method: "POST",
        headers: { authorization: "Bearer " + pass },
        body: "{}",
      })
    ).json();
  const { token } = await phone("/pair", code);
  return async () =>
    (await phone("/companion?conversation=scout", token)).turns;
}
