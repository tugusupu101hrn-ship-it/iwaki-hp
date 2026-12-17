// Film K HP お問い合わせフォーム受付係（Vercel Function）
// フォーム送信を受け取り、Resend経由で岩城さんのGmailへメール転送する。
// 必要な環境変数（Vercel側に設定。コードには書かない）:
// RESEND_API_KEY … ResendのAPIキー（秘密の鍵）
// CONTACT_TO_EMAIL … 宛先（未設定時は tugu.supu.10.1.hrn@gmail.com）
// CONTACT_FROM_EMAIL … 差出人（未設定時は Film K HP <onboarding@resend.dev>）
// ドメイン認証後は Film K <contact@hokkaidofilmk.com> 等に変更可

const TYPE_LABELS = {
corporate: "企業PR・採用動画",
mapping: "プロジェクションマッピング",
drone: "ドローン撮影",
photo: "写真撮影",
youtube: "YouTube運用代行",
other: "その他・未定",
};

const LIMITS = { name: 100, company: 200, email: 254, tel: 50, message: 5000};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// 簡易レート制限（同じIPから1分間に5回まで）。サーバーのメモリ内だけの
// 仕組みなので完全ではないが、荒らしの初動を止めるには十分。
const hits = new Map();
function rateLimited(ip) {
const now = Date.now();
const arr = (hits.get(ip) || []).filter((t) => now - t < 60_000);
arr.push(now);
hits.set(ip, arr);
if (hits.size > 1000) hits.clear();
return arr.length > 5;
}

function clean(value, max) {
if (typeof value!== "string") return "";
return value.trim().slice(0, max);
}

function validate(body) {
const data = {
name: clean(body.name, LIMITS.name),
company: clean(body.company, LIMITS.company),
email: clean(body.email, LIMITS.email),
tel: clean(body.tel, LIMITS.tel),
type: clean(body.type, 50),
message: clean(body.message, LIMITS.message),
};
if (!data.name) return { error: "お名前を入力してください。"};
if (!EMAIL_RE.test(data.email)) return { error: "メールアドレスの形式を確認してください。"};
if (!TYPE_LABELS[data.type]) return { error: "ご相談の種類を選択してください。"};
if (!data.message) return { error: "ご相談内容を入力してください。"};
return { data};
}

async function sendMail(data) {
const apiKey = process.env.RESEND_API_KEY;
if (!apiKey) throw new Error("RESEND_API_KEY is not set");
const to = process.env.CONTACT_TO_EMAIL || "tugu.supu.10.1.hrn@gmail.com";
const from = process.env.CONTACT_FROM_EMAIL || "Film K HP <onboarding@resend.dev>";
const typeLabel = TYPE_LABELS[data.type];
// 件名に改行が入らないよう1行化する
const safeName = data.name.replace(/[\r\n]+/g, " ");
const text = [
"Film K HPのお問い合わせフォームから送信がありました。",
"",
`お名前：${data.name}`,
`会社名：${data.company || "（未入力）"}`,
`メール：${data.email}`,
`電話：${data.tel || "（未入力）"}`,
`ご相談の種類：${typeLabel}`,
"",
"―― ご相談内容 ――",
data.message,
"",
"※ このメールにそのまま返信すると、送信者へ届きます（Reply-To設定済み）。",
].join("\n");

const res = await fetch("https://api.resend.com/emails", {
method: "POST",
headers: {
Authorization: `Bearer ${apiKey}`,
"Content-Type": "application/json",
},
body: JSON.stringify({
from,
to: [to],
reply_to: data.email,
subject: `\u3010HP\u304a\u554f\u3044\u5408\u308f\u305b\u3011${typeLabel}／${safeName}様`,
text,
}),
});
if (!res.ok) {
// 個人情報をログに残さない。ステータスだけ記録する。
console.error("Resend send failed:", res.status);
throw new Error("mail send failed");
}
}

module.exports = async (req, res) => {
if (req.method!== "POST") {
res.status(405).json({ ok: false, error: "Method not allowed"});
return;
}
const ip =
(req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
req.socket?.remoteAddress ||
"unknown";
if (rateLimited(ip)) {
res.status(429).json({ ok: false, error: "送信が続いています。少し時間をおいてお試しください。"});
return;
}

let body = req.body;
if (typeof body === "string") {
try {
body = JSON.parse(body);
} catch {
body = null;
}
}
if (!body || typeof body!== "object") {
res.status(400).json({ ok: false, error: "送信内容を読み取れませんでした。"});
return;
}

// ハニーポット（人間には見えない罠欄）。入っていたら自動送信とみなし、
// 成功したふりをして静かに捨てる。
if (typeof body.website === "string" && body.website.trim()!== "") {
res.status(200).json({ ok: true});
return;
}
// 表示直後の即送信（3秒未満）も自動送信の可能性が高いので捨てる。
// startedAtが無い場合は判定しない（JS無効環境などを誤って弾かない）。
if (typeof body.startedAt === "number" && Date.now() - body.startedAt < 3000) {
res.status(200).json({ ok: true});
return;
}

const { data, error} = validate(body);
if (error) {
res.status(400).json({ ok: false, error});
return;
}

try {
await sendMail(data);
res.status(200).json({ ok: true});
} catch {
res.status(502).json({
ok: false,
error: "送信に失敗しました。お手数ですが、お電話（080-1891-3093）またはメールでご連絡ください。",
});
}
};
