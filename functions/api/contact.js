// Handles the contact form (layouts/_default/contact.html): checks that a person sent it, then
// hands the message to FormKeep, which emails it to the business.
//
// The form used to post straight to FormKeep, where robots posted to it directly: most of what
// arrived was spam, and it counted against FormKeep's monthly allowance, after which FormKeep
// holds real messages back. So the FormKeep address is no longer in the page, and nothing reaches
// it without passing Cloudflare Turnstile here first.
//
// Set in the Pages project (Settings > Variables and Secrets), for Production and Preview:
//   TURNSTILE_SECRET  the secret of the Turnstile widget whose site key is in hugo.toml
//   FORMKEEP_URL      the FormKeep form's address, https://formkeep.com/f/<id>

// What the form sends, with the longest value each may have.
const FIELDS = { name: 120, email: 200, phone: 40, address: 200, service: 120, other_service: 200, message: 4000 };
const REQUIRED = ["name", "email", "phone", "address", "service"];
const LARGEST_BODY = 20_000;

export async function onRequestPost({ request, env }) {
  const sent = () => Response.redirect(new URL("/message-sent/", request.url), 303);
  const problem = () => Response.redirect(new URL("/message-problem/", request.url), 303);

  if (!env.TURNSTILE_SECRET || !env.FORMKEEP_URL) {
    console.error("The contact form is not set up: TURNSTILE_SECRET or FORMKEEP_URL is missing.");
    return problem();
  }
  if (Number(request.headers.get("Content-Length") ?? 0) > LARGEST_BODY) return problem();

  let form;
  try {
    form = await request.formData();
  } catch {
    return problem();
  }

  // The hidden field only robots fill in. They are told it worked, so they do not try another way.
  if (form.get("website")) return sent();

  const message = new URLSearchParams();
  for (const [name, longest] of Object.entries(FIELDS)) {
    const value = form.get(name) ?? "";
    if (typeof value !== "string" || value.length > longest) return problem();
    message.set(name, value.trim());
  }
  if (REQUIRED.some((name) => message.get(name) === "")) return problem();
  if (message.get("service") === "Other" && message.get("other_service") === "") return problem();

  const token = form.get("cf-turnstile-response");
  if (typeof token !== "string" || !(await passedTurnstile(token, request, env.TURNSTILE_SECRET))) return problem();

  const handed = await fetch(env.FORMKEEP_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      // FormKeep refuses requests that name no browser.
      "User-Agent": request.headers.get("User-Agent") ?? "",
      Referer: request.headers.get("Referer") ?? new URL("/contact/", request.url).toString(),
    },
    body: message,
  });
  if (!handed.ok) {
    console.error(`FormKeep did not take the message: ${handed.status}`);
    return problem();
  }
  return sent();
}

async function passedTurnstile(token, request, secret) {
  const check = new URLSearchParams({ secret, response: token });
  const visitor = request.headers.get("CF-Connecting-IP");
  if (visitor) check.set("remoteip", visitor);
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: check });
  if (!response.ok) return false;
  const result = await response.json();
  return result.success === true;
}
