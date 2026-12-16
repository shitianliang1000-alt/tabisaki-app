// 位置情報を使う前の同意（#446）。
//
// 位置情報は、押したときだけ（「現在地から探す」・旅の当日の「着いたら知らせる」）使います。
// その前に1度だけ、何に使い、何をしないかを見せて、同意を取ります。
//
//   ・使いみち: いちばん近い駅を出発地に入れる／旅程の次の立ち寄り先に着いたかを見る
//   ・しないこと: 位置を送らない・保存しない（この端末の画面の中で比べるだけ）
//
// 同意したことは、この端末の localStorage に「版と日時」だけ覚えます（位置そのものは持ちません）。
// 文を変えたら CONSENT_VERSION を上げます。前の版への同意では使いません（もう一度聞きます）。
// 設定の「位置情報の同意を取り消す」で、いつでも消せます。

export const CONSENT_KEY = "tabisaki.consent.location";
export const CONSENT_VERSION = 1;

/** 画面に出す文。ここを変えたら CONSENT_VERSION を上げます。 */
export const CONSENT_TEXT = [
  "現在地は、次のことにだけ使います。",
  "・いちばん近い駅を、出発地の欄に入れる（「現在地から探す」）",
  "・旅の当日に、次の立ち寄り先に着いたかを見る（「着いたら知らせる」）",
  "現在地は、この端末の中で比べるだけです。どこにも送らず、保存もしません。",
  "同意はあとから設定で取り消せます。端末の設定で、位置情報の許可を切ることもできます。",
].join("\n");

function store(storage) {
  try { return storage ?? globalThis.localStorage ?? null; } catch { return null; }
}

/** いまの版の文に同意しているか。 */
export function hasLocationConsent(storage) {
  try {
    const v = JSON.parse(store(storage)?.getItem(CONSENT_KEY) ?? "null");
    return v?.v === CONSENT_VERSION && typeof v.at === "string";
  } catch {
    return false;
  }
}

export function saveLocationConsent(storage, now = new Date()) {
  try { store(storage)?.setItem(CONSENT_KEY, JSON.stringify({ v: CONSENT_VERSION, at: now.toISOString() })); } catch { /* 覚えられなければ、次も聞きます */ }
}

export function withdrawLocationConsent(storage) {
  try { store(storage)?.removeItem(CONSENT_KEY); } catch { /* 消せなくても続けます */ }
}

/**
 * 同意を確かめます。まだなら dialog を出して聞きます。
 *
 * @param {{storage?: Storage, dialog?: HTMLDialogElement|null, now?: Date}} opts
 *   dialog は index.html の #location-consent（文の欄・「同意して使う」「使わない」のボタン）
 * @returns {Promise<boolean>} 使ってよいか
 */
export function askLocationConsent({ storage, dialog, now = new Date() } = {}) {
  if (hasLocationConsent(storage)) return Promise.resolve(true);
  if (!dialog?.showModal) return Promise.resolve(false);
  const text = dialog.querySelector("#location-consent-text");
  if (text) text.textContent = CONSENT_TEXT;
  return new Promise((resolve) => {
    const yes = dialog.querySelector("#location-consent-yes");
    const no = dialog.querySelector("#location-consent-no");
    const done = (ok) => {
      yes?.removeEventListener("click", onYes);
      no?.removeEventListener("click", onNo);
      dialog.removeEventListener("cancel", onNo);
      if (dialog.open) dialog.close();
      if (ok) saveLocationConsent(storage, now);
      resolve(ok);
    };
    const onYes = () => done(true);
    const onNo = () => done(false);
    yes?.addEventListener("click", onYes);
    no?.addEventListener("click", onNo);
    dialog.addEventListener("cancel", onNo);
    dialog.showModal();
  });
}
