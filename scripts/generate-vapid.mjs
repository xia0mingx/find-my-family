// Prints a fresh VAPID keypair for Web Push. Run once: `npm run vapid`.
// Paste the output into .env.local — the public key goes in twice, once for the
// browser (NEXT_PUBLIC_) and once for the sender.
import webpush from "web-push";

const { publicKey, privateKey } = webpush.generateVAPIDKeys();

console.log(`NEXT_PUBLIC_VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.log("VAPID_SUBJECT=mailto:you@example.com");
