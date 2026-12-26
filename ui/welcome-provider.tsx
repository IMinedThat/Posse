import { useEffect, useState } from "react";
import {
  loopback,
  keyAuth,
  chatEndpoints,
  type Model,
  type Provider,
} from "../controller/providers.ts";
import { KeyForm, keyed, brands, useAccounts, type Plan } from "./accounts.tsx";
import { api, CatalogFailure } from "./bots.tsx";

export function ProviderSetup({
  provider,
  bot,
  hook,
  choose,
  back,
}: {
  provider: Provider | Plan;
  bot: string;
  hook: ReturnType<typeof useAccounts>;
  choose: (model: string) => Promise<void>;
  back: () => void;
}) {
  const { state, busy, problem, connect, act } = hook;
  const { name, icon: Icon } = brands[provider];
  const account = keyAuth(provider) ? state?.keys[provider] : undefined;
  const available = !keyAuth(provider) || account?.unlocked;
  const [models, list] = useState<Model[]>(),
    [model, pick] = useState(""),
    [error, fail] = useState(""),
    [retry, again] = useState(0),
    [saving, save] = useState(false);
  const local = loopback(provider);
  useEffect(() => {
    if (!available) return;
    let gone = false;
    fail("");
    list(undefined);
    api("preferences", bot, { op: "discover", provider })
      .then(({ models }: { models: Model[] }) => {
        if (gone) return;
        if (!models?.length) throw Error();
        list(models);
        pick((models.find((m) => !m.older) ?? models[0]).id);
      })
      .catch((e) => {
        if (!gone)
          fail(
            local
              ? "No models found. Start the server and load a chat model, then try again."
              : e instanceof CatalogFailure
                ? e.message
                : "Couldn’t load the models. Check your connection and try again.",
          );
      });
    return () => {
      gone = true;
    };
  }, [available, retry, bot, provider]);
  const off = busy || saving;
  return (
    <>
      <h1 tabIndex={-1}>
        <Icon /> {name}
      </h1>
      <p>
        {local
          ? `Use a chat model served at ${chatEndpoints[provider]} on the computer running Posse. No key is sent. Check whether your server forwards requests or charges for them.`
          : keyAuth(provider)
            ? `${provider === "zen" ? "Zen uses an API key, separate from the OpenCode app. " : ""}Your messages, files and relevant chat history go to ${brands[provider].company}. API usage may cost extra, separate from any plan.`
            : "Your messages and relevant context count toward your plan."}
      </p>
      {keyAuth(provider) && account && !account.unlocked ? (
        <KeyForm
          {...keyed[provider]}
          name={name.replace(/ API$/, "")}
          saved={account.stored}
          passphrase={account.stored || !state!.remembers}
          busy={busy}
          problem={problem?.brand === provider ? problem.text : undefined}
          submit={(key, secret) => connect(provider, key, secret)}
        />
      ) : models ? (
        <>
          <label>
            Chat model
            <select value={model} onChange={(e) => pick(e.target.value)}>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name ?? m.id}
                </option>
              ))}
            </select>
          </label>
          <button
            className="setup-go"
            data-next
            disabled={off}
            onClick={async () => {
              save(true);
              fail("");
              try {
                await choose(model);
              } catch {
                fail("Couldn’t select this model. Try again.");
              } finally {
                save(false);
              }
            }}
          >
            Use this model
          </button>
        </>
      ) : error ? (
        <button className="setup-go" data-next onClick={() => again(retry + 1)}>
          Try again
        </button>
      ) : (
        <p role="status">Looking for models…</p>
      )}
      {error && (
        <p role="alert" className="setup-note">
          {error}
        </p>
      )}
      <div className="setup-more">
        <button className="quiet" disabled={off} onClick={back}>
          Back
        </button>
        {account?.unlocked && error && !models && (
          <button
            className="quiet"
            disabled={off}
            onClick={() =>
              void act(provider, "forget", { everyone: !account.own })
            }
          >
            Remove {account.own ? "bot" : "shared"} key
          </button>
        )}
      </div>
    </>
  );
}
