const updatedOn = "29 November 2026";

function legalPage(title: string, subtitle: string, updated: string, body: string) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="index,follow">
  <title>${title} · Anekio</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body { margin: 0; background: #f5f8fc; color: #102a43; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; line-height: 1.65; }
    header { background: #173b77; color: #fff; padding: 32px 24px 72px; }
    header > div, main { max-width: 860px; margin: 0 auto; }
    .brand { display: inline-flex; align-items: center; gap: 10px; color: #fff; font-weight: 800; font-size: 20px; text-decoration: none; }
    .mark { display: grid; width: 34px; height: 34px; place-items: center; border-radius: 10px; background: #2e67f0; font-size: 17px; }
    h1 { margin: 44px 0 8px; font-size: clamp(32px, 5vw, 46px); line-height: 1.1; letter-spacing: -.035em; }
    header p { max-width: 600px; margin: 0; color: #dbeafe; }
    main { position: relative; margin-top: -38px; margin-bottom: 64px; padding: 36px clamp(22px, 5vw, 52px) 48px; border: 1px solid #dfe7f1; border-radius: 22px; background: #fff; box-shadow: 0 18px 48px rgba(15, 41, 66, .10); }
    .updated { display: inline-block; margin: 0 0 30px; padding: 6px 10px; border-radius: 999px; background: #eff6ff; color: #1d4ed8; font-size: 13px; font-weight: 700; }
    h2 { margin: 36px 0 8px; color: #173b77; font-size: 21px; line-height: 1.3; }
    h3 { margin: 24px 0 6px; font-size: 16px; }
    p, li { font-size: 16px; }
    ul { padding-left: 23px; }
    li + li { margin-top: 7px; }
    a { color: #1d4ed8; font-weight: 700; }
    .notice { margin-top: 28px; padding: 18px 20px; border: 1px solid #bfdbfe; border-radius: 14px; background: #eff6ff; }
    footer { margin-top: 42px; padding-top: 24px; border-top: 1px solid #e5edf6; color: #62748a; font-size: 14px; }
  </style>
</head>
<body>
  <header>
    <div>
      <a class="brand" href="/"><span class="mark">A</span> Anekio</a>
      <h1>${title}</h1>
      <p>${subtitle}</p>
    </div>
  </header>
  <main>
${body}
    <footer>© ${new Date().getFullYear()} Anekio. This page is public and does not require sign-in. <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/data-deletion">Data deletion</a></footer>
  </main>
</body>
</html>`;
}

export function privacyPolicyHtml() {
  return legalPage("Privacy Policy", "How Anekio handles school, family, staff, and device information.", updatedOn, `
    <p class="updated">Last updated: ${updatedOn}</p>

    <p>Anekio is a school operations platform for schools, their staff, students, parents, and authorised administrators. This policy explains how Anekio collects, uses, stores, and shares personal and sensitive information when you use the Anekio mobile app, web application, public payment pages, and related services (together, the “Service”).</p>

    <h2>1. Who is responsible for your information</h2>
    <p>The school or organisation that invites you to Anekio controls the student, parent, staff, attendance, academic, and fee records it enters into the Service. Anekio processes those records on that school’s instructions to provide the Service. For school-owner enquiries, trials, subscriptions, and support requests made directly to Anekio, Anekio is responsible for the related contact and account information.</p>

    <h2>2. Information we collect</h2>
    <ul>
      <li><strong>Account and contact information:</strong> name, email address, mobile number, role, school or organisation, login identifiers, and password or one-time-code authentication data.</li>
      <li><strong>School operations records:</strong> student and parent details, date of birth, admission and class information, attendance, timetable, assessments, notices, documents, transport and fee settings. Schools may choose to enter additional information relevant to their own operations.</li>
      <li><strong>Financial records:</strong> invoices, fee line items, payment status, receipts, payment method, and payment references. Card, UPI, or bank credentials are handled by the payment provider and are not stored by Anekio.</li>
      <li><strong>Files and documents:</strong> documents, images, generated school records, and supporting uploads that an authorised user chooses to add.</li>
      <li><strong>Device and app information:</strong> device push-notification token and basic technical information needed to deliver notices, maintain security, and diagnose service failures.</li>
      <li><strong>Optional permissions:</strong> camera access only when you choose to scan a school or attendance QR code. Anekio does not access the camera when the scanner is not being used.</li>
      <li><strong>Connected-service data:</strong> if an authorised school user connects Google Sheets, we receive the Google account identity, access token, and the selected spreadsheet information needed to create, read, or import that sheet.</li>
    </ul>

    <h2>3. How we use information</h2>
    <ul>
      <li>Provide school operations features, account access, authentication, notices, documents, attendance, academic records, and fees.</li>
      <li>Create invoices and receipts, process or reconcile payments, and respond to payment, subscription, and support requests.</li>
      <li>Protect accounts, prevent fraud or misuse, troubleshoot, maintain, and improve the Service.</li>
      <li>Send service communications, including requested one-time login codes, password resets, payment confirmations, and notifications that a school chooses to send.</li>
      <li>Meet legal, accounting, regulatory, and enforceable government requirements where applicable.</li>
    </ul>

    <h2>4. How information is shared</h2>
    <p>We do not sell personal information or use student or school data for advertising. We share information only as needed to operate the Service:</p>
    <ul>
      <li><strong>Within a school:</strong> with authorised school administrators, staff, parents, and students according to the school’s configured access permissions.</li>
      <li><strong>Cloud infrastructure and storage:</strong> with hosting, database, and storage providers, including Vercel, Neon, and Amazon Web Services, that process information to host the Service and store authorised files.</li>
      <li><strong>Payments:</strong> with the payment provider selected by the school, such as Razorpay, Cashfree, or BillDesk, to create, verify, or reconcile an online payment. Their own privacy policies govern their handling of payment credentials.</li>
      <li><strong>WhatsApp (Meta):</strong> when a school sends fee reminders, receipts, attendance alerts, or notices on WhatsApp, the parent’s mobile number and the message content are sent to Meta’s WhatsApp Business Platform to deliver the message. Delivery status and replies are stored with the school’s records.</li>
      <li><strong>Google:</strong> only when a school administrator elects to connect Google Sheets or uses Google authentication.</li>
      <li><strong>Service providers and authorities:</strong> with providers that help us operate the Service, or where disclosure is required by law, needed to protect rights and safety, or necessary in connection with a business transfer.</li>
    </ul>

    <h2>5. Retention and deletion</h2>
    <p>We keep school records while the school maintains its account and for the period needed to provide the Service, meet legal or accounting obligations, resolve disputes, and enforce agreements. A school administrator may request export or deletion of its organisation’s data by contacting us. Individual students, parents, and staff should first contact their school, which controls those records. We will process verified requests in accordance with applicable law and our obligations to the school.</p>

    <h2>6. Security</h2>
    <p>We use access controls, encrypted network connections, role-based permissions, authentication safeguards, and restricted cloud storage practices designed to protect information. No method of transmission or storage is completely secure, so users should protect their credentials and notify us promptly of suspected unauthorised access.</p>

    <h2>7. Children’s information</h2>
    <p>Anekio is used by schools to manage student records, including records about children. Schools are responsible for obtaining any notices, permissions, or consents required from parents or guardians. Anekio does not knowingly use children’s personal information for advertising or sell it.</p>

    <h2>8. Your choices and rights</h2>
    <p>Depending on applicable law, you may request access, correction, deletion, restriction, or a copy of information about you. Contact your school first for records it controls. For Anekio-controlled account, enquiry, trial, or support data, contact us using the details below. We may need to verify your identity and may retain limited information where required by law.</p>

    <h2>9. Changes to this policy</h2>
    <p>We may update this policy when the Service or legal requirements change. We will post the updated version on this page and revise the “Last updated” date. Material changes may also be communicated through the Service or to the relevant school administrator.</p>

    <h2>10. Contact us</h2>
    <p>For privacy questions, requests, or complaints, email <a href="mailto:support@anekio.com">support@anekio.com</a> with the subject line “Privacy request”.</p>

    <div class="notice"><strong>For Google Play users:</strong> this policy applies to the Anekio Android app (package <code>in.anekio.school</code>) as well as the Anekio web application.</div>
`);
}

export function termsHtml() {
  return legalPage("Terms of Service", "The terms for schools and their users on Anekio.", updatedOn, `
    <p class="updated">Last updated: ${updatedOn}</p>

    <p>These terms apply to the Anekio mobile app, web application, public payment pages, WhatsApp messages, and related services (the “Service”), provided by Anekio, a registered MSME (Udyam) business in Bengaluru, India. By creating an account, signing in, or paying through the Service, you agree to these terms.</p>

    <h2>1. Who uses Anekio</h2>
    <p>Anekio is a school operations platform. A school or organisation (the “School”) subscribes to the Service and invites its administrators, staff, students, and parents. The School decides who has access and what each role can see and do.</p>

    <h2>2. Accounts</h2>
    <ul>
      <li>Keep your login details private. You are responsible for activity under your account.</li>
      <li>Give accurate information. Tell your School or us promptly if you suspect unauthorised access.</li>
      <li>School administrators are responsible for the users they invite and the permissions they grant.</li>
    </ul>

    <h2>3. School data</h2>
    <p>The School owns and controls the student, parent, staff, attendance, academic, and fee records it adds. Anekio processes that data only to provide the Service, as described in our <a href="/privacy">Privacy Policy</a>. The School is responsible for having the right to add that data and for any notices or consents required from parents, guardians, or staff.</p>

    <h2>4. Subscriptions and payments</h2>
    <ul>
      <li>Schools pay for the Service at the price shown on their quote, invoice, or payment link. Prices include applicable taxes where stated.</li>
      <li>One-time charges (such as onboarding) are paid once; plan fees renew for the period shown unless the School stops renewing.</li>
      <li>Fees that parents pay to a School go to that School through the payment method the School chooses. Anekio is not the seller of school services and does not hold school fees.</li>
      <li>Refunds of a School’s subscription are handled case by case; contact us. Refunds of school fees are decided by the School.</li>
    </ul>

    <h2>5. Messages</h2>
    <p>Schools may send fee reminders, receipts, attendance alerts, and notices by app notification, email, SMS, or WhatsApp. Schools must send only messages related to their relationship with the recipient and must stop messaging anyone who asks them to. WhatsApp messages are delivered through Meta’s WhatsApp Business Platform and are also subject to Meta’s terms.</p>

    <h2>6. Acceptable use</h2>
    <p>Do not misuse the Service: no unlawful content, spam, attempts to access other schools’ data, interference with the Service’s security or availability, or reverse engineering except where the law allows it.</p>

    <h2>7. Availability and changes</h2>
    <p>We work to keep the Service available and secure but cannot promise it will be uninterrupted or error-free. We may improve or change features; we will tell Schools in advance about changes that materially reduce what they pay for.</p>

    <h2>8. Ending use</h2>
    <p>A School may stop using the Service at any time. We may suspend accounts that break these terms or leave subscriptions unpaid after notice. A School may request an export or deletion of its data as described on our <a href="/data-deletion">Data deletion</a> page.</p>

    <h2>9. Liability</h2>
    <p>To the extent the law allows, Anekio is not liable for indirect or consequential losses, and our total liability to a School for any claim is limited to the fees that School paid us in the 12 months before the claim.</p>

    <h2>10. Law and disputes</h2>
    <p>These terms are governed by the laws of India. Courts in Bengaluru, Karnataka have jurisdiction, subject to any rights you have under applicable consumer law.</p>

    <h2>11. Contact</h2>
    <p>Questions about these terms: <a href="mailto:support@anekio.com">support@anekio.com</a>.</p>
`);
}

export function dataDeletionHtml() {
  return legalPage("Data deletion", "How to ask Anekio to delete your data.", updatedOn, `
    <p class="updated">Last updated: ${updatedOn}</p>

    <p>You can ask us to delete personal data that Anekio holds about you. Because schools control the records they add, the right place to ask depends on what you want deleted.</p>

    <h2>1. Parents, students, and staff</h2>
    <p>Your School controls your profile, attendance, academic, and fee records. Ask your School’s office first; their administrator can correct or remove your details in Anekio. If your School does not respond, email us (below) and we will contact the School on your behalf.</p>

    <h2>2. Schools</h2>
    <p>A School administrator can request an export and full deletion of the School’s data. Email us from the School’s registered admin email address with the subject “Delete school data” and the School’s name.</p>

    <h2>3. Your own Anekio account, or WhatsApp messages</h2>
    <p>To delete your own login, the WhatsApp messages and delivery records linked to your mobile number, or information you gave us directly (such as a demo or trial request), email <a href="mailto:support@anekio.com?subject=Data%20deletion%20request">support@anekio.com</a> with the subject “Data deletion request”, and include:</p>
    <ul>
      <li>Your name and the mobile number or email address linked to your account</li>
      <li>Your School’s name, if you use Anekio through a School</li>
      <li>What you want deleted</li>
    </ul>

    <h2>4. What happens next</h2>
    <ul>
      <li>We confirm your request within 3 working days and may ask you to verify your identity.</li>
      <li>We complete deletion within 30 days and email you when it is done.</li>
      <li>We may keep a limited record where the law requires it, for example tax invoices and payment receipts, for the period the law sets.</li>
      <li>Deleted data is removed from backups as those backups expire.</li>
    </ul>

    <h2>5. If you signed in with Facebook or connected WhatsApp</h2>
    <p>Disconnecting Anekio in your Facebook or Meta Business settings stops Anekio’s access. To also delete the data Anekio already holds, send the request above.</p>
`);
}
