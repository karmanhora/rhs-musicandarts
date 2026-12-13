import { Link } from "react-router-dom";
import { ArrowLeft, Mail } from "lucide-react";
import { Alert, Stage } from "../components/ui";
import { APP_NAME, ORG_NAME } from "../lib/constants";

/**
 * The public legal pages: `/privacy` and `/terms`.
 *
 * These are the in-app, self-contained renderings of
 * `docs/privacy/PRIVACY_POLICY.md` and `docs/privacy/TERMS_OF_USE.md`, so a
 * student, parent, or district reviewer can read them without a GitHub account.
 *
 * Two rules for this file:
 *  1. Every page must stay reachable **signed out** — a privacy policy the
 *     public cannot open is not a notice. The routes are registered in App.tsx
 *     for the signed-out tree as well.
 *  2. Every claim must match what the code actually does. The privacy policy is
 *     published and in effect; it carries no placeholders, and it must not
 *     claim district approval, a written school agreement, or legal compliance
 *     that the project does not have.
 */

type LegalPage = "privacy" | "terms" | "license";

interface LegalSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
}

interface LegalDoc {
  title: string;
  kicker: string;
  updated: string;
  /** Optional opening panel. Only the licensing notice uses it today. */
  lead?: string;
  facts?: { label: string; value: string }[];
  /** Optional review notice. The published privacy policy has none. */
  banner?: string;
  /** Optional clickable contact block rendered after the sections. */
  contact?: { email: string; note: string };
  sections: LegalSection[];
}

const CONTACT_EMAIL = "privacy@rhsattendance.org";
const EFFECTIVE_DATE = "December 9, 2026";

const PRIVACY: LegalDoc = {
  title: "Privacy Policy",
  kicker: "Privacy",
  updated: `Effective date: ${EFFECTIVE_DATE} · Last updated: ${EFFECTIVE_DATE}`,
  contact: {
    email: CONTACT_EMAIL,
    note: "Questions about this policy, or a privacy request about the app itself, can be sent to this address.",
  },
  sections: [
    {
      heading: "1. About this policy",
      paragraphs: [
        `This policy explains how the ${APP_NAME} app (the "App") handles personal information. The App is an independent, free attendance-management tool used by music and arts programs at Redmond High School (RHS). It is operated by an independent developer ("we", "us").`,
        "The App is not an official Lake Washington School District service. This policy does not state or imply district approval, endorsement, or a written agreement with the school or district.",
        "It applies to the website at rhsattendance.org and to the attendance features it provides. It does not apply to other websites or to Google's own services.",
      ],
    },
    {
      heading: "2. What the App does and who it is for",
      paragraphs: [
        "The App lets an approved music or arts program keep a roster, schedule rehearsals and events, invite members, record attendance and check-ins, and give staff attendance summaries. Students can see their own attendance and their program's events.",
        "It is intended for RHS students and staff in approved programs, used at the direction of school staff. Students may use it only through the account and program their school or program staff set up.",
      ],
    },
    {
      heading: "3. Information we collect",
      paragraphs: ["We collect the information needed to run attendance for a program:"],
      bullets: [
        "Account information: your email address, a sign-in account identifier, your password (stored in hashed form by our authentication provider, never by the App's own database), and whether your email address has been confirmed.",
        "Profile information: your name and display name, an optional biography, an optional profile picture you upload, and your instrument or section where a program records one.",
        "Program membership and roles: which program(s) you belong to, your role (for example student, section leader, secretary, or director), your section, and whether your membership is active.",
        "Attendance records: the event, whether you were present, absent, late, or excused, the time of a check-in, whether a check-in was late, and an excused reason if staff record one.",
        "Staff notes: private notes that program staff may attach to an attendance record. These are visible to authorized staff, not to the student the note is about.",
        "Invitations: if staff invite someone by email, the invited person's name and email address are stored until the invitation is accepted or cancelled. A teacher invitation code may also be stored in hashed form.",
        "Program scheduling data: events, event types, dates, times, locations, and notes. If staff connect a public Google Calendar feed, the feed address and the imported event details are stored for that program.",
        "Your own additions: personal calendar items you create in the App, and in-app notifications sent to you.",
        "Optional email updates: each program membership records whether you have chosen to receive a daily email about upcoming events (on by default, and you can turn it off).",
        "Security and technical data: records of successful and failed check-in attempts and join-code attempts (join-code attempts include an IP address), plus standard request logs kept by our hosting and database providers, which may include IP address, browser type, and timestamps.",
        "Analytics and error data: the pages you open (with anything after '?' or '#' removed), the actions described in this policy — for example, a check-in (including whether it was late), an absence request or decision, or a staff attendance change — error reports, and technical information such as browser type, device type, and IP address. A signed-in account is identified only by an internal account ID, never by name or email.",
      ],
    },
    {
      heading: "4. Google Sign-In and Google Calendar",
      paragraphs: [
        "Google sign-in is optional. It is one way to sign in; you can also create an account with an email address and password. When you choose “Continue with Google”, Google authenticates you and shares basic account information with our authentication provider, Supabase Auth. That information is typically your name, email address, profile picture, and a Google account identifier.",
        "We use the email address and Google account identifier to create or sign in to your App account, and your name may be used to prefill your profile. We do not receive your Google password. We do not request access to Google Calendar, Gmail, Google Drive, Google Contacts, or any other Google service, we do not read your private Google account data, and we do not post anything to Google on your behalf. Your use of Google sign-in is also governed by Google's own privacy policy.",
        "Separately, a staff member may choose to paste a public iCal address from Google Calendar so that the program's events appear in the App. This is not part of Google sign-in, requests no Google API permissions or OAuth scopes, and does not access anyone's private calendar. It reads only the public feed at the address staff provide, and stores that address and the imported event details for the program. A public calendar feed can be read by anyone who has its URL, so staff should connect only a calendar approved for public sharing.",
      ],
    },
    {
      heading: "5. How we use information",
      bullets: [
        "To create and authenticate accounts, confirm email addresses, and let you reset a password or change your email address.",
        "To build and show program rosters, memberships, roles, sections, and invitations.",
        "To schedule events and record attendance, check-ins, late arrivals, excused absences, and staff notes.",
        "To give students their own attendance and staff the summaries and reports their role allows.",
        "To send necessary service emails: address confirmation, password reset, invitations, security notices about your account, and optional upcoming-event emails you can turn off.",
        "To keep the App secure and working: preventing abuse, limiting repeated failed attempts, troubleshooting errors, and maintaining audit records.",
        "To understand which features are used and to find and fix errors. This analytics data is not used for advertising or to build advertising profiles.",
      ],
    },
    {
      heading: "6. Who can see your information",
      paragraphs: [
        "Access is enforced by the database itself (row-level security and server-side checks), not only by which screen you open. Within a program:",
      ],
      bullets: [
        "Students can see their own attendance and their program's events; they cannot see other students' attendance, and they cannot read staff notes.",
        "Section leaders can see attendance for their own section, as their permissions allow.",
        "Secretaries and directors can see roster and attendance information for their own program.",
        "Program administrators and the developer, using restricted server credentials for support and maintenance, may access information when needed to operate the App.",
        "People in other programs cannot see your program's information.",
      ],
    },
    {
      heading: "7. Service providers and sharing",
      paragraphs: [
        "We do not sell personal information, show targeted advertising, build advertising profiles, or share information with data brokers. We use one analytics and error-tracking service, PostHog, to understand how the App is used and to find errors. It is not used for advertising, and it does not receive your name, email address, password, or the text of staff notes. Information is shared only with the providers needed to run the App, and with the school as described below:",
      ],
      bullets: [
        "Supabase provides the database, authentication, file storage for profile pictures, and server functions. It processes the information described in this policy on our behalf.",
        "Vercel hosts the website and serves its files. Its request logs may contain technical information such as IP address and the page requested.",
        "PostHog provides product analytics and error tracking. It receives the pages you open (with anything after '?' or '#' removed), the actions described in this policy (for example, a check-in that records lateness, an absence request or decision, or a staff attendance change), internal program and event identifiers, error reports, and technical information such as browser type, device type, and IP address, from which an approximate location may be derived. A signed-in account is identified by an internal account ID only. Session replay, automatic capture of clicks and typing, and surveys are turned off.",
        "Resend delivers email — account confirmation, password reset, invitations, and optional event emails — through Supabase Auth and the App's server functions. It processes recipients' email addresses and the content of those messages.",
        "Google is used only for optional Google sign-in, and, separately, when staff choose to import a public Google Calendar feed as described in section 4.",
        "The school or program may be given access to its own program's records on request, and we may disclose information if required by law or where necessary to protect someone's safety.",
      ],
    },
    {
      heading: "8. Storage and security",
      paragraphs: [
        "Information is stored in Supabase's hosted PostgreSQL database and private file storage. Profile pictures are kept in a private storage bucket and shown through short-lived signed links, not public URLs. Access is limited with database row-level security, least-privilege roles, and server-side permission checks, and data is encrypted in transit with TLS. Server credentials are restricted to the server and are never included in the browser app.",
        "No system is perfectly secure, and we cannot guarantee that unauthorized access, loss, or misuse will never happen. We do not claim any specific security certification for the App.",
      ],
    },
    {
      heading: "9. How long we keep information",
      paragraphs: [
        "Account information and profile details are kept while your account exists. Attendance records and related event records belong to the program's school records and are kept for as long as the program needs them for its records; we do not set a shorter period for them.",
        "When you delete your account, the App deletes your sign-in account and removes your memberships, roles, reminders, in-app notifications, personal calendar items, and check-in attempt records. Your profile's name and picture are replaced with “Deleted account”, and your signup information is deleted. Attendance already recorded stays in the program's records under that de-identified profile, so the roster's history remains accurate. Staff notes and events you created stay too, but no longer show you as their author. This is de-identification, not complete erasure, and it may not be irreversible in every circumstance.",
        "Invitations that are never accepted are removed by a maintenance cleanup, and program staff can cancel one directly. Check-in sessions and their codes expire after a few minutes. Security and request logs are kept only as long as needed for abuse prevention, troubleshooting, and provider operations; we do not currently apply a fixed deletion period to them. Our providers may keep backups for the period their plans specify. Analytics events, including error reports, are kept in PostHog for the retention period of its current plan (one year on the Free plan, two years on a paid plan). PostHog does not create a person profile for you; analytics events are linked only by the internal account ID.",
      ],
    },
    {
      heading: "10. Account deletion and your privacy choices",
      paragraphs: [
        "You can delete your own account in the App: open Account settings, choose the Privacy tab, and select “Delete my account”. The App asks you to confirm, then permanently deletes your sign-in account and profile details as described in section 9. Programs where you are the only director are archived rather than deleted, so their attendance records are not lost.",
        `You can also ask a program director to correct a name, section, or membership, or to remove you from a roster. For requests about the App itself, including access to or correction of information, contact ${CONTACT_EMAIL}. For a school record, your school's records office handles inspection and correction requests under the district's records policy (LWSD Policy 3231); we will forward a request we receive to the program or school.`,
        "You can ask us to delete the analytics events linked to your account.",
      ],
    },
    {
      heading: "11. Children and student information",
      paragraphs: [
        "The App is intended for Redmond High School students and staff and is not directed to children under 13. Students should use the account their school or program provides, and a student under 13 should not create an account.",
        "The App handles student information in a school context. Some of it may be an education record under FERPA, and the school remains responsible for its education records. This policy explains our own practices; it is not a contract with the school, and it does not by itself establish compliance with FERPA, Washington's student privacy law (RCW 28A.604), or any district requirement. Those determinations belong to the school or district. If a program serving students under 13 is added, additional safeguards will be required and this policy will be updated before that use.",
      ],
    },
    {
      heading: "12. Cookies, local storage, and sessions",
      paragraphs: [
        "The App does not use advertising cookies. It uses PostHog, a product-analytics and error-tracking service. PostHog keeps a random identifier in memory for the current page, not in a cookie or in your browser's local storage, and the App does not track you across other websites. PostHog receives the page path with anything after '?' or '#' removed (so a check-in code in a link is not sent), the actions described in this policy, internal program and event identifiers, error reports, and technical information such as browser type, device type, and IP address, from which an approximate location may be derived. It does not receive your name, email address, password, or the text of staff notes. Session replay, automatic capture of clicks and typing, and surveys are off.",
        "To keep you signed in, the App stores your Supabase Auth session in your browser's local storage; signing out removes it from that browser. During sign-in, the authentication service may keep short-lived values needed to complete the flow.",
        "Google's sign-in pages are operated by Google and may use Google's own cookies under Google's privacy policy. Our hosting and database providers keep standard request logs as described above.",
      ],
    },
    {
      heading: "13. Security incidents",
      paragraphs: [
        "If we become aware of a security incident involving personal information, we will investigate, take steps to contain it, and notify affected users and the school or program as required by applicable law.",
      ],
    },
    {
      heading: "14. Changes to this policy",
      paragraphs: [
        "We may update this policy when the App or its providers change. The effective date at the top shows when the current version took effect. For a material change, we will post the updated policy here and give notice in the App or by email where appropriate before it applies to information already collected.",
      ],
    },
  ],
};

const TERMS: LegalDoc = {
  title: "Terms of Use",
  kicker: "Terms",
  updated: "Draft — no effective date yet",
  banner:
    "This is a draft for school/district and legal review. It is not yet in effect and " +
    "is not legal advice. If the school adopts its own terms, those govern.",
  sections: [
    {
      heading: "1. What this is",
      paragraphs: [
        `The ${APP_NAME} ("the App") is a free tool for approved RHS music and arts programs. It is provided as-is, without warranty of any kind.`,
      ],
    },
    {
      heading: "2. Who may use it",
      paragraphs: [
        "Staff and students in approved programs, at school direction. Accounts may be created only for the program's legitimate use.",
      ],
    },
    {
      heading: "3. Your responsibilities",
      paragraphs: [
        "Use the App only for its attendance purpose. Do not attempt to access another program's data, share QR codes or check-in codes with people outside the program, or upload unlawful content.",
      ],
    },
    {
      heading: "4. No warranty / limited liability",
      paragraphs: [
        "The App is offered free of charge and may be unavailable or contain errors. To the extent permitted by law, the operator is not liable for indirect or consequential loss arising from use of the App.",
        "This clause must be reviewed by a parent or guardian if the operator is a minor, and by district counsel before the school relies on it. It does not and cannot waive the district's or any individual's legal obligations.",
      ],
    },
    {
      heading: "5. Privacy",
      paragraphs: ["See our Privacy Policy for how information is collected and used."],
    },
    {
      heading: "6. Ownership",
      paragraphs: [
        "The software is owned by the developer. Student information entered into the App belongs to the school and students, not to the developer.",
      ],
    },
    {
      heading: "7. Termination",
      paragraphs: [
        "The school may stop using the App at any time; the developer may suspend a program for misuse.",
      ],
    },
    {
      heading: "8. School agreement",
      paragraphs: [
        "If a school agreement is executed, it takes precedence over these terms for the school's use.",
      ],
    },
  ],
};

const LICENSE_NOTICE: LegalDoc = {
  title: "Copyright & Licensing",
  kicker: "Copyright & Licensing",
  updated: "Effective date: November 1, 2026",
  lead:
    "This page explains who owns the original work in the Redmond High School Music and Arts Attendance app, what may be done with it, and how maintenance is authorised. It is a licensing notice, not legal advice.",
  facts: [
    { label: "Copyright holder", value: "Karman Hora" },
    { label: "Status", value: "Proprietary · All Rights Reserved" },
    { label: "Effective", value: "November 1, 2026" },
  ],
  contact: {
    email: CONTACT_EMAIL,
    note:
      "For permission requests or questions about this notice. This is the project's existing published contact address; a request is not permission until it is granted in writing.",
  },
  sections: [
    {
      heading: "1. Copyright Ownership",
      paragraphs: [
        "Karman Hora is the copyright holder of the original materials in this project: the application's source code, its documentation, and the interface and visual designs created for it.",
        "Those materials are protected by copyright from the date they were created. This page records the position for the project as it stands on the effective date; the repository's LICENSE file is the formal notice.",
        "Third-party libraries, frameworks, fonts, icons, and other assets are not claimed as original work. They remain the property of their respective authors and are used under their own licenses.",
      ],
    },
    {
      heading: "2. Proprietary Software",
      paragraphs: [
        "This is proprietary software. It is not open source, and no open-source license is granted for the original materials.",
        "The website and the GitHub repository are public: the site serves its authorized programs, and the repository is part of the developer's portfolio. Public visibility is not a license.",
        "You may view the website and the public repository. Viewing, cloning, or forking through GitHub's own features does not grant permission to reuse the original code in another product, to republish it, or to operate an unauthorized copy.",
      ],
    },
    {
      heading: "3. Restrictions",
      paragraphs: [
        "Unauthorized reproduction, redistribution, commercial reuse, and republication of the original copyrighted materials are not permitted without appropriate authorization.",
        "In particular, no permission is granted to:",
      ],
      bullets: [
        "Copy or reproduce the software or substantial portions of its original source code.",
        "Modify, redistribute, republish, or create derivative works from the original materials.",
        "Use the software or its original materials for commercial purposes.",
        "Claim authorship or ownership of the original project.",
        "Reuse substantial portions of the software in another project without prior written permission.",
      ],
    },
    {
      heading: "4. Third-Party Components",
      paragraphs: [
        "The application uses third-party libraries, frameworks, fonts, and icons, including React, Vite, Tailwind CSS, React Router, the Supabase JavaScript client, lucide-react, html5-qrcode, qrcode.react, and locally bundled IBM Plex Sans and Barlow Condensed fonts.",
        "Those components remain subject to their respective licenses, including the SIL Open Font License for the bundled fonts. Nothing on this page overrides, narrows, or replaces a third-party license, and no third-party file or dependency has been modified to add the copyright holder's name.",
      ],
    },
    {
      heading: "5. Future Maintenance and Succession",
      paragraphs: [
        "The copyright holder may authorize a designated successor in writing to maintain and operate the application after graduation. That authorization can cover bug fixes, security work, dependency and infrastructure updates, and approved development.",
        "Maintenance authorization does not transfer copyright ownership of the original materials, and it does not make the successor the author of the original work. Technical maintenance and copyright ownership are separate matters.",
        "Future contributions are governed by their own written terms. A contribution is not assumed to belong to the copyright holder merely because it was made to this project.",
      ],
    },
    {
      heading: "6. Permission Requests",
      paragraphs: [
        "Written permission is required for uses not permitted by this notice or by a third-party license. A request should identify the material, the intended use, whether the use is commercial, and how the material would be distributed.",
        "The project's published contact address is " + CONTACT_EMAIL + ". It is the only contact address published by this project; do not rely on an address found elsewhere. A request is not permission until the copyright holder answers in writing.",
      ],
    },
  ],
};

const PAGE_LINKS: Record<LegalPage, { to: string; label: string }> = {
  privacy: { to: "/privacy", label: "Privacy Policy" },
  terms: { to: "/terms", label: "Terms of Use" },
  license: { to: "/license", label: "Copyright & Licensing" },
};

/** Public legal pages — readable without signing in. */
export function LegalScreen({ page }: { page: LegalPage }) {
  const doc = page === "privacy" ? PRIVACY : page === "terms" ? TERMS : LICENSE_NOTICE;
  const others = (Object.keys(PAGE_LINKS) as LegalPage[]).filter((key) => key !== page);

  return (
    <div className="min-h-full overflow-x-hidden bg-[var(--cue-page)] text-[var(--cue-ink)]">
      <header className="safe-t mx-auto flex max-w-3xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
        <Link
          viewTransition
          to="/"
          className="motion-press inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] text-sm font-semibold text-[var(--cue-muted)] hover:text-[var(--cue-ink)]"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          Back to the app
        </Link>
        {/* The org name is decorative here; on a phone it would only truncate. */}
        <span className="type-label hidden truncate sm:block">
          {ORG_NAME}
        </span>
      </header>

      <main className="mx-auto max-w-3xl px-5 pb-16 sm:px-8">
        <p className="type-label text-[var(--cue-green)]">
          {doc.kicker}
        </p>
        <h1 className="type-title mt-2">
          {doc.title}
        </h1>
        <p className="mt-3 text-sm text-[var(--cue-muted)]">{doc.updated}</p>

        {doc.lead ? (
          <Stage motif className="mt-7 p-5 sm:p-7">
            <p className="type-kicker text-[var(--cue-gold-on-brand)]">The notice in short</p>
            <p className="mt-2 max-w-2xl text-[0.9375rem] leading-relaxed text-[var(--cue-stage-ink)]">
              {doc.lead}
            </p>
            {doc.facts ? (
              <dl className="mt-6 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-3">
                {doc.facts.map((fact) => (
                  <div key={fact.label} className="min-w-0">
                    <dt className="type-label text-[var(--cue-gold-on-brand)]">{fact.label}</dt>
                    <dd className="mt-1 text-sm font-semibold text-[var(--cue-stage-ink)]">
                      {fact.value}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </Stage>
        ) : null}

        {doc.banner ? (
          <div className="mt-5">
            <Alert tone="warn">{doc.banner}</Alert>
          </div>
        ) : null}

        <div className="mt-8 space-y-7">
          {doc.sections.map((section) => (
            <section key={section.heading}>
              <h2 className="type-heading">{section.heading}</h2>
              {section.paragraphs?.map((text) => (
                <p key={text} className="mt-2 text-sm leading-relaxed text-[var(--cue-muted)]">
                  {text}
                </p>
              ))}
              {section.bullets ? (
                <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-[var(--cue-muted)]">
                  {section.bullets.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : null}
            </section>
          ))}
        </div>

        {doc.contact ? (
          <section className="mt-10 rounded-[var(--radius-panel)] border border-[var(--cue-line)] bg-[var(--cue-panel)] p-5">
            <h2 className="type-heading">Contact</h2>
            <a
              href={`mailto:${doc.contact.email}`}
              className="mt-2 inline-flex min-h-11 items-center gap-2 break-all text-sm font-semibold text-[var(--cue-action)] underline decoration-[var(--cue-gold)] decoration-2 underline-offset-4"
            >
              <Mail aria-hidden="true" className="h-4 w-4 shrink-0" />
              {doc.contact.email}
            </a>
            <p className="mt-1 text-sm leading-relaxed text-[var(--cue-muted)]">{doc.contact.note}</p>
          </section>
        ) : null}

        <footer className="mt-10 border-t border-[var(--cue-border)] pt-5">
          <nav
            aria-label="Legal documents"
            className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-5"
          >
            {others.map((key) => (
              <Link
                key={key}
                viewTransition
                to={PAGE_LINKS[key].to}
                className="inline-flex min-h-11 items-center text-sm font-semibold text-[var(--cue-leaf)] underline decoration-[var(--cue-gold)] decoration-2 underline-offset-4"
              >
                Read the {PAGE_LINKS[key].label}
              </Link>
            ))}
            {page === "license" ? (
              <a
                href="https://github.com/karmanhora/rhs-musicandarts/blob/main/LICENSE"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center text-sm font-semibold text-[var(--cue-leaf)] underline decoration-[var(--cue-gold)] decoration-2 underline-offset-4"
              >
                LICENSE file on GitHub
              </a>
            ) : null}
          </nav>
          <p className="type-meta mt-4">© 2026 Karman Hora. All Rights Reserved.</p>
        </footer>
      </main>
    </div>
  );
}
