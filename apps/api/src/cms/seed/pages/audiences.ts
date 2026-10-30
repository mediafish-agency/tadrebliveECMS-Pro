/**
 * The audience pages (owner, 2026-10-30: in Egypt, «مدرسين الدروس الخصوصية»، «المدرسين بشكل عام»، «سناتر الدروس الخصوصية»):
 * one indexable page per reader, with the copy of docs/design/copy/audiences.md (which mirrors this file) and the primary
 * terms K51–K53 of docs/design/copy/seo-keywords.md.
 *
 * Their place: `/features/<slug>`, kind `feature`. A top-level group (`/for/*`) is not one the site has: it is not in
 * PLATFORM_SITE_PATHS, the visible and JSON-LD breadcrumbs are the feature pages' only, and the editor's address rule has
 * no prefix for it. As feature pages they get the crumbs, the sitemap, hreflang and the hub's ItemList with no new code.
 *
 * A page: `hero`, four to six sections on the reader's day (each a `feature-rows` with EXISTING `feat.*` screenshots: an
 * `alternate` per language, each hidden in the other; a `stacked` one in both languages for a run without the media), the
 * plans (`pricing`: bound to the plans' rows, so no price is written here — the rule of /pricing and
 * test/cms-seed/seed-content.spec.ts), `faq` with FAQPage JSON-LD, `feature-grid` of guides, `cta-band`. The share images
 * are existing ones too (`og.feat.*`): this release ships no media.
 *
 * Every claim was checked against the code (2026-10-30), not against other marketing text. For a tutor on his own:
 *  - the group needs a teacher, subject, grade and payment plan (tenant.schema `groups`), the room is optional: he adds
 *    himself as the teacher (the start list's step «أضف أول مدرس»);
 *  - the signup asks for «اسم المركز»: nothing checks it is a center's name, and the owner holds every permission;
 *  - the camera is on the reception screen only (shared/camera-scan, pos.page.ts), never the session register; it needs
 *    https and a current Chrome or Safari; a scan opens the student's card, then «تسجيل الحضور» (help 30);
 *  - the reception screen works on a phone (e2e/pos-phone.spec.ts); «طباعة الإيصال تلقائيًا بعد التحصيل» is a device setting;
 *  - a message leaves from his own number with a tap per parent (wa.me, help 09), or by itself once a number is connected
 *    through his own Meta account (help 12: not running on the app, Meta's payment method);
 *  - sessions: created for the next «توليد الحصص لمدة» days (28 by default) when an active group with a schedule is saved,
 *    then «توليد الحصص» (help 03).
 * «التعلّم» always names «باقة التعلّم», and protection is said only in the approved lines (docs/design/copy/learning/claims.md).
 */
import type { L, SiteLink, SiteSection } from '@ecms/shared';
import { BOOK_DEMO, NO_SHOT, START_TRIAL, ctaBand, l, link, noText, pageHero, qa, section, seo } from '../kit.js';
import { withMedia } from '../media/resolve.js';
import type { SeedMedia } from '../media/types.js';
import type { SeedPage } from '../types.js';
import { FEATURE_SHOTS } from './feature-shots.js';

type Pair = [string, string];
type Lang = 'ar' | 'en';

interface Row {
  /** the manifest shot key without its view: `feat.attendance.sheet` → `.desk.ar` / `.desk.en` */
  shot: string;
  device: 'desk' | 'phone';
  title: Pair;
  text: Pair;
  more?: SiteLink;
}

interface Block {
  key: string;
  title: Pair;
  subtitle: Pair;
  rows: Row[];
}

interface Guide {
  icon: string;
  title: Pair;
  text: Pair;
  href: string;
}

interface AudienceCopy {
  /** the page slug after `features/` */
  slug: string;
  /** the section-id prefix */
  key: string;
  /** the page's name: its breadcrumb and its cards on the home page and /features */
  title: Pair;
  h1: Pair;
  lead: Pair;
  mock: 'attendance' | 'results' | 'pos';
  blocks: Block[];
  pricing: { title: Pair; subtitle: Pair };
  faq: [string, string, string, string][];
  guides: Guide[];
  cta: Pair;
  /** an existing share image (`og.feat.<name>`) */
  og: string;
  seo: [string, string, string, string];
  order: number;
}

const HIDDEN_IN: Record<Lang, { ar: boolean; en: boolean }> = { ar: { ar: false, en: true }, en: { ar: true, en: false } };

const CTA_LEAD = (): L => l('تجربة مجانية لمدة 14 يومًا بكل المزايا، دون بيانات دفع.', 'A 14-day free trial with every feature, no payment details.');
const PRICE_NOTE = (): L => l('الأسعار شاملة ضريبة القيمة المضافة 14%', 'Prices include 14% VAT');

/** The browser bar's path of a desk shot, as the shot's own feature page shows it. */
const SHOT_PATHS: ReadonlyMap<string, string> = new Map(Object.values(FEATURE_SHOTS).flatMap((f) => [...f.rows, ...(f.tools?.rows ?? [])])
  .filter((r) => r.device === 'desk').map((r): [string, string] => [r.shot, r.path ?? '']));

function shotOf(m: SeedMedia, r: Row, lang: Lang) {
  const media = m.ref(`${r.shot}.${r.device}.${lang}`);
  if (!media) return null;
  return { media, clip: null, frame: r.device === 'phone' ? 'phone' as const : 'browser' as const, framePath: r.device === 'phone' ? null : SHOT_PATHS.get(r.shot) || null };
}

function blockSections(a: AudienceCopy, b: Block, band: 'white' | 'paper', m: SeedMedia): SiteSection[] {
  const id = `${a.key}${b.key}`;
  const item = (r: Row) => ({ title: l(...r.title), text: l(...r.text), bullets: [], mock: null, link: r.more ?? null, before: noText() });
  const data = { title: l(...b.title), subtitle: l(...b.subtitle) };
  const shots = (['ar', 'en'] as const).flatMap((lang) => {
    const items = b.rows.flatMap((r) => {
      const shot = shotOf(m, r, lang);
      return shot ? [{ ...item(r), ...shot }] : [];
    });
    return items.length ? [section(`${id}${lang}`, 'feature-rows', 'alternate', { ...data, items }, { band, hidden: HIDDEN_IN[lang] })] : [];
  });
  if (shots.length) return shots;
  return [section(id, 'feature-rows', 'stacked', { ...data, items: b.rows.map((r) => ({ ...item(r), media: null, ...NO_SHOT() })) }, { band })];
}

function audiencePage(a: AudienceCopy): SeedPage {
  const build = (m: SeedMedia) => {
    const hero = section(`${a.key}hero`, 'hero', 'mockup', { ...pageHero(l(...a.h1), l(...a.lead), START_TRIAL(), BOOK_DEMO()), mock: a.mock }, { band: 'paper' });
    // white and paper keep alternating after the hero's paper, whatever the number of sections
    const bandAt = (i: number): 'white' | 'paper' => (i % 2 === 0 ? 'white' : 'paper');
    const blocks = a.blocks.flatMap((b, i) => blockSections(a, b, bandAt(i), m));
    const n = a.blocks.length;
    const pricing = section(`${a.key}plans`, 'pricing', 'cards', {
      title: l(...a.pricing.title), subtitle: l(...a.pricing.subtitle), showToggle: true, defaultPeriod: 'month', planCodes: [], note: PRICE_NOTE(), bullets: [], paymentMethods: [],
    }, { band: bandAt(n) });
    const faq = section(`${a.key}faq`, 'faq', 'accordion', {
      title: l('الأسئلة الشائعة', 'Frequently asked questions'),
      items: a.faq.map(([qA, aA, qE, aE]) => qa(qA, aA, qE, aE)),
      jsonLd: true,
      more: null,
    }, { band: bandAt(n + 1) });
    const guides = section(`${a.key}guides`, 'feature-grid', 'cards', {
      title: l('اقرأ أيضًا', 'Read next'),
      subtitle: noText(),
      columns: 4,
      items: a.guides.map((g) => ({ icon: g.icon, title: l(...g.title), text: l(...g.text), link: { label: l(...g.title), href: g.href }, bullets: [] })),
    }, { band: bandAt(n + 2) });
    const cta = section(`${a.key}cta`, 'cta-band', 'contrast', ctaBand(l(...a.cta), CTA_LEAD()));
    return { sections: [hero, ...blocks, pricing, faq, guides, cta], seo: { ...seo(...a.seo), ogImageMediaId: m.optional(`og.feat.${a.og}`)?.mediaId ?? null } };
  };
  return {
    slug: `features/${a.slug}`,
    kind: 'feature',
    title: l(...a.title),
    nav: { header: false, footer: false, order: a.order },
    langs: ['ar', 'en'],
    legalVersion: null,
    ...withMedia(build),
  };
}

const AUDIENCES: AudienceCopy[] = [
  /* ---------------------------------------------------------------- the private tutor, on his own */
  {
    slug: 'private-tutors', key: 'atutor', order: 30, mock: 'attendance', og: 'attendance',
    title: ['مدرسو الدروس الخصوصية', 'Private tutors'],
    h1: ['برنامج لمدرسي الدروس الخصوصية: مجموعاتك على هاتفك', 'Software for private tutors: your groups on your phone'],
    lead: ['تدرّس مجموعاتك بنفسك، دون موظف استقبال ودون قارئ رموز؟ يجمع ECMS Pro مواعيدك وحضور طلابك ومن دفع ومن لم يدفع ورسائل أولياء الأمور في نظام واحد يعمل في متصفح هاتفك.',
      'You teach your own groups, with no receptionist and no scanner? ECMS Pro keeps your schedule, your students’ attendance, who has paid and your messages to parents in one system that runs in your phone’s browser.'],
    blocks: [
      {
        key: 'groups',
        title: ['مجموعاتك وحصصك في مكان واحد', 'Your groups and sessions in one place'],
        subtitle: ['تبدأ من جدولك الأسبوعي: ماذا تدرّس، ولمن، ومتى.', 'You start from your weekly timetable: what you teach, to whom and when.'],
        rows: [
          {
            shot: 'feat.groups-schedules.list', device: 'phone',
            title: ['مجموعة لكل صف ومادة', 'A group for every grade and subject'],
            text: ['أنشئ المجموعة باسمها ومادتها وصفها ومواعيدها الأسبوعية وخطة الدفع. القاعة اختيارية، فلا يلزمك مقر تسجله في النظام، وتضيف نفسك مدرسًا باسمك مرة واحدة.',
              'Create a group with its name, subject, grade, weekly schedule and payment plan. The room is optional, so you need no premises to record, and you add yourself as the teacher once.'],
            more: link('المجموعات والمواعيد', 'Groups and schedules', '/features/groups-schedules'),
          },
          {
            shot: 'feat.groups-schedules.sessions', device: 'desk',
            title: ['الحصص تُنشأ من المواعيد', 'Sessions come from the schedule'],
            text: ['عند حفظ مجموعة نشطة لها مواعيد، تُنشأ حصصها للأيام القادمة: 28 يومًا إن لم تغيّر «توليد الحصص لمدة» في الإعدادات. وبعد هذه المدة اضغط «توليد الحصص» في صفحة المجموعة لتمدّها.',
              'When you save an active group with a schedule, its sessions are created for the coming days: 28 unless you change “Generate sessions for” in the settings. After that, press “Generate sessions” on the group’s page to extend them.'],
          },
        ],
      },
      {
        key: 'attend',
        title: ['الحضور بهاتفك، دون قارئ رموز', 'Attendance on your phone, no scanner'],
        subtitle: ['بضغطة من كشف الحصة، أو بكاميرا الهاتف إن طبعت بطاقات لطلابك.', 'A tap on the session register, or your phone’s camera if you print cards for your students.'],
        rows: [
          {
            shot: 'feat.attendance.sheet', device: 'phone',
            title: ['كشف الحصة في يدك', 'The register in your hand'],
            text: ['افتح حصة اليوم من هاتفك: لكل طالب حاضر أو متأخر أو بعذر أو غائب بضغطة، ثم «الكل حاضر» أو «الباقون غائبون» لتنهي الكشف. لا يحتاج ذلك إلى بطاقات ولا إلى قارئ.',
              'Open today’s session on your phone: present, late, excused or absent in one tap per student, then “All present” or “Rest absent” to finish the register. This needs no cards and no scanner.'],
            more: link('الحضور والحضور الذاتي', 'Attendance and self check-in', '/features/attendance'),
          },
          {
            shot: 'feat.reception.camera-scan', device: 'phone',
            title: ['أو امسح البطاقة بالكاميرا', 'Or scan the card with the camera'],
            text: ['افتح شاشة الاستقبال على هاتفك، واضغط «مسح بالكاميرا» ووجّهها إلى بطاقة الطالب، فتظهر بياناته، ثم اضغط «تسجيل الحضور». المسح بالكاميرا في شاشة الاستقبال وحدها، ويعمل على الرابط الآمن (https) في أحدث إصدار من Chrome أو Safari. وتطبع البطاقات على ورق A4.',
              'Open the reception screen on your phone, press “Scan with camera” and point it at the student’s card; their details open, then press “Check in”. Camera scanning is on the reception screen only, over the secure link (https) in a current Chrome or Safari. Cards print on A4 paper.'],
            more: link('شاشة الاستقبال والإيصالات', 'Reception screen and receipts', '/features/reception'),
          },
        ],
      },
      {
        key: 'money',
        title: ['من دفع ومن لم يدفع', 'Who has paid and who has not'],
        subtitle: ['بدل دفتر تراجعه آخر الشهر، ترى ما على كل طالب في أي وقت.', 'Instead of a notebook you check at the end of the month, you see what each student owes at any time.'],
        rows: [
          {
            shot: 'feat.payments.overdue', device: 'desk',
            title: ['المتأخرون أمامك', 'Overdue students in view'],
            text: ['خطة دفع لكل مجموعة: بالشهر أو بالحصة أو الدورة كاملة أو بالتقسيط. يُضاف مستحق كل شهر في بدايته، وتعرض تصفية واحدة الطلاب المتأخرين في السداد ومقدار ما على كل منهم.',
              'A payment plan for each group: monthly, per session, full course or installments. Each month’s fee is added at its start, and one filter lists the students behind on their fees and what each one owes.'],
            more: link('المدفوعات والأقساط والاسترداد', 'Payments, installments and refunds', '/features/payments'),
          },
          {
            shot: 'feat.reception.card', device: 'desk',
            title: ['تحصيل بإيصال، والطابعة اختيارية', 'Collecting with a receipt, the printer optional'],
            text: ['ابحث عن الطالب بكوده أو اسمه أو رقم محموله في شاشة الاستقبال، واكتب المبلغ، فيُسجَّل إيصال مرقّم. وإن لم تكن لديك طابعة، فأوقف «طباعة الإيصال تلقائيًا بعد التحصيل» من «إعدادات الجهاز»، واطبعه لاحقًا متى أردت.',
              'Find the student by code, name or mobile number on the reception screen and enter the amount, and a numbered receipt is recorded. With no printer, turn off “Print the receipt right after collecting” in “Device settings” and print it later whenever you want.'],
          },
        ],
      },
      {
        key: 'whatsapp',
        title: ['واتساب لأولياء الأمور من رقمك', 'WhatsApp to parents from your own number'],
        subtitle: ['الرسالة مكتوبة وجاهزة، وأنت من يرسلها.', 'The message is written and ready, and you send it.'],
        rows: [
          {
            shot: 'feat.reminders.absences', device: 'phone',
            title: ['ضغطة لكل ولي أمر', 'One tap per parent'],
            text: ['تجد كل غائب ومعه رسالة جاهزة إلى ولي أمره، وكذلك رسائل المستحقات. اضغط «إرسال عبر واتساب»، فتُفتح المحادثة في واتساب على هاتفك والرسالة مكتوبة، فترسلها من رقمك دون أي إعداد. وتفتح كل ضغطة محادثة ولي أمر واحد.',
              'Every absent student is listed with a ready message for their parent, and likewise the dues messages. Press “Send on WhatsApp” and the chat opens in WhatsApp on your phone with the message written, and you send it from your number with no setup. Each press opens one parent’s chat.'],
            more: link('رسائل الغياب والمستحقات', 'Absence and dues messages', '/features/reminders'),
          },
          {
            shot: 'feat.whatsapp-business.ticks', device: 'desk',
            title: ['إرسال مباشر، إن احتجت إليه', 'Direct sending, if you need it'],
            text: ['لترسل الرسائل دون فتح واتساب وترى التسليم والقراءة، اربط رقمًا على واتساب للأعمال من حسابك لدى Meta. يتطلب ذلك رقمًا لا يعمل حاليًا على تطبيق واتساب، ووسيلة دفع لدى Meta التي تحاسبك على الرسائل، ولا يضيف ECMS Pro أي رسوم عليها.',
              'To send without opening WhatsApp and see delivered and read, connect a number on WhatsApp Business through your own Meta account. It takes a number not running on the WhatsApp app and a payment method with Meta, which bills you for the messages; ECMS Pro adds no fee on them.'],
            more: link('دليل ربط الرقم', 'The connection guide', '/help/messages/whatsapp-business'),
          },
        ],
      },
      {
        key: 'marks',
        title: ['الدرجات والنتائج دون أوراق', 'Marks and results without paper'],
        subtitle: ['ما ترصده في الحصة يصل إلى ولي الأمر.', 'What you record in the session reaches the parent.'],
        rows: [
          {
            shot: 'feat.marks.scores', device: 'desk',
            title: ['التسميع والواجب والاختبارات', 'Recitation, homework and exams'],
            text: ['خانتا التسميع والواجب في كشف الحصة نفسه، بالدرجة العظمى التي تحددها، واختبارات ترصد درجاتها وتنشر نتائجها عند اعتمادها.',
              'The recitation and homework boxes are on the session register itself, out of the maximum you set, and exams have their scores entered and their results published when you approve them.'],
            more: link('الدرجات ونتائج واتساب', 'Marks and WhatsApp results', '/features/marks'),
          },
          {
            shot: 'feat.marks.results-phone', device: 'phone',
            title: ['رابط نتائج لكل طالب', 'A results link for every student'],
            text: ['صفحة خاصة تفتح دون تسجيل دخول: الحضور والتسميع والواجب والاختبارات المنشورة بالتقدير، ترسل رابطها إلى ولي الأمر عبر واتساب.',
              'A private page that opens without signing in: attendance, recitation, homework and published exams with their ratings, whose link you send to the parent on WhatsApp.'],
          },
        ],
      },
      {
        key: 'start',
        title: ['تبدأ وحدك، خطوة بخطوة', 'You start on your own, step by step'],
        subtitle: ['لا تحتاج إلى من يجهّز لك النظام، ولا إلى تطبيق تنزّله.', 'You need nobody to set it up for you, and no app to download.'],
        rows: [
          {
            shot: 'feat.dashboard.home', device: 'phone',
            title: ['سبع خطوات تتابع تقدمك فيها', 'Seven steps that track your progress'],
            text: ['عند أول دخول تعرّفك جولة ترحيبية بالنظام، ثم تظهر قائمة «ابدأ مركزك خطوة بخطوة»: الشعار، وأول مدرس وهو أنت، ومجموعة وحصصها، وطلابك، وبطاقاتهم، وحضور أول حصة، وأول دفعة. وبجوار كل خطوة «أرني كيف».',
              'At your first sign-in a welcome tour shows you around, then the “Set up your center step by step” list appears: the logo, the first teacher, which is you, a group and its sessions, your students, their cards, the first attendance and the first payment. Beside each step is “Show me how”.'],
            more: link('إنشاء حسابك وخطواتك الأولى', 'Creating your account, first steps', '/help/getting-started/create-your-center'),
          },
          {
            shot: 'feat.import-export.students', device: 'desk',
            title: ['طلابك في ملف إكسل؟', 'Your students in an Excel file?'],
            text: ['انقلهم بربط أعمدة الملف ومراجعة البيانات قبل الحفظ، بدل كتابتهم من جديد.', 'Bring them over by matching the file’s columns and reviewing the data before saving, instead of typing them again.'],
            more: link('الاستيراد والتصدير', 'Import and export', '/features/import-export'),
          },
        ],
      },
    ],
    pricing: {
      title: ['كم يكلفك؟', 'What does it cost you?'],
      subtitle: ['سعر ثابت للحساب كله، مهما كان عدد طلابك. تكفيك «الباقة الأساسية» لإدارة مجموعاتك، وتضيف «باقة التعلّم» إليها المقررات والاختبارات الإلكترونية.',
        'One flat price for the whole account, however many students you have. The Basic plan is enough to run your groups; the Learning plan adds online courses and quizzes.'],
    },
    faq: [
      ['أعمل وحدي وليس لدي مركز، فهل يصلح لي؟',
        'نعم. لا يشترط النظام موظفين ولا مقرًا ولا ما يسمّيه كثيرون «السنتر»: تنشئ حسابك برقم محمولك، فتكون مالك الحساب وتملك كل الصلاحيات. ويسمّي النظام حسابك «مركزًا»، فاكتب في «اسم المركز» اسمك أو الاسم الذي يعرفك به طلابك.',
        'I work alone and have no center. Is it for me?',
        'Yes. The system asks for no staff and no premises: you create your account with your mobile number, so you are the account’s owner, with every permission. The system calls your account a “center”, so under “Center name” write your own name or the name your students know you by.'],
      ['هل أحتاج إلى قارئ رموز أو طابعة؟',
        'لا. تسجّل الحضور من كشف الحصة بضغطة، أو تمسح البطاقة بكاميرا الهاتف في شاشة الاستقبال، ويُسجَّل الإيصال برقمه دون طباعة. وتحتاج إلى طابعة عادية فقط إن أردت طباعة بطاقات الطلاب أو الإيصالات.',
        'Do I need a scanner or a printer?',
        'No. You take attendance on the session register with a tap, or scan the card with your phone’s camera on the reception screen, and a receipt is recorded with its number without printing. You need an ordinary printer only if you want to print student cards or receipts.'],
      ['هل يعمل كله من الهاتف؟ وهل أنزّل تطبيقًا؟',
        'يعمل النظام في متصفح الهاتف، فلا يوجد تطبيق تنزّله. كشف الحضور ورسائل واتساب وشاشة الاستقبال بما فيها التحصيل تعمل على الهاتف، أما استيراد ملف إكسل وطباعة البطاقات فأيسر على الكمبيوتر.',
        'Does it all work on a phone? Do I download an app?',
        'The system runs in the phone’s browser, so there is no app to download. The attendance register, WhatsApp messages and the reception screen, collecting included, work on a phone; importing an Excel file and printing cards are easier on a computer.'],
      ['هل تخرج رسائل واتساب من رقمي؟',
        'نعم. بضغطة «إرسال عبر واتساب» تُفتح المحادثة على هاتفك وتخرج الرسالة من رقم واتساب الذي تستخدمه، لولي أمر واحد في كل مرة. وللإرسال المباشر دون فتح واتساب، اربط رقمًا على واتساب للأعمال من حسابك لدى Meta، ولا يمكن أن يعمل هذا الرقم على التطبيق في الوقت نفسه.',
        'Do WhatsApp messages come from my number?',
        'Yes. “Send on WhatsApp” opens the chat on your phone and the message leaves from the WhatsApp number you use, one parent at a time. To send directly without opening WhatsApp, connect a number on WhatsApp Business through your own Meta account; that number cannot run on the app at the same time.'],
      ['كم يكلفني وأنا مدرس واحد؟',
        'لا يوجد سعر أقل للمدرس الواحد: تدفع سعر الباقة نفسه الذي يدفعه مركز أكبر، دون رسوم على عدد الطلاب. تجد سعر الباقتين أعلى هذه الأسئلة وفي [صفحة الأسعار](/pricing). وتبدأ بتجربة مجانية 14 يومًا على «باقة التعلّم» دون بيانات دفع، وعند الدفع تختار «الباقة الأساسية» إن لم تحتج إلى التعلّم.',
        'What does it cost me as a single tutor?',
        'There is no lower price for a single tutor: you pay the same plan price as a bigger center, with no per-student fees. Both plans’ prices are above these questions and on the [pricing page](/pricing). You start with a 14-day free trial on the Learning plan with no payment details, and when you pay you choose the Basic plan if you do not need Learning.'],
    ],
    guides: [
      { icon: 'calendar-days', title: ['تنظيم مجموعات الدروس الخصوصية', 'Organizing tutoring groups'], text: ['المواعيد والسعة والحصص التعويضية.', 'Schedules, capacity and make-up sessions.'], href: '/blog/organizing-tutoring-groups' },
      { icon: 'banknote', title: ['متابعة مستحقات الطلاب', 'Tracking student fees'], text: ['كيف تتابع المتأخرات وتذكّر أولياء الأمور.', 'How to follow arrears and remind parents.'], href: '/blog/student-dues-and-arrears' },
      { icon: 'message-circle', title: ['رسائل واتساب لأولياء الأمور', 'WhatsApp messages to parents'], text: ['من أين تُرسل الرسائل وكيف تعدّل نصوصها.', 'Where messages are sent from and how to edit them.'], href: '/help/messages/whatsapp-messages' },
      { icon: 'users', title: ['لديك مدرسون وموظفون؟', 'Do you have teachers and staff?'], text: ['إذا كبرت مجموعاتك، فهذه الصفحة لك.', 'If your groups have grown, this page is for you.'], href: '/features/tutoring-centers' },
    ],
    cta: ['جرّب ECMS Pro مع مجموعاتك', 'Try ECMS Pro with your groups'],
    seo: ['برنامج لمدرسي الدروس الخصوصية ومجموعاتهم',
      'للمدرس الذي يدير مجموعاته بنفسه: المواعيد والحصص، والحضور بكاميرا الهاتف دون قارئ، ومن دفع ومن لم يدفع، ورسائل واتساب من رقمك، والدرجات. جرّبه 14 يومًا.',
      'Software for private tutors and their groups',
      'For tutors running their own groups: schedules, attendance with your phone’s camera, who has paid, WhatsApp from your own number, and marks. Free for 14 days.'],
  },

  /* ---------------------------------------------------------------- the teacher in general */
  {
    slug: 'teachers', key: 'ateacher', order: 31, mock: 'results', og: 'marks',
    title: ['المدرسون', 'Teachers'],
    h1: ['برنامج للمدرسين: نظّم طلابك ودرجاتهم', 'Software for teachers: organize your students and marks'],
    lead: ['طلابك في أكثر من مجموعة، ودرجاتهم في أوراق متفرقة، وأولياء أمورهم يسألون عنهم؟ ينظّم ECMS Pro ذلك كله لك أنت، وفي «باقة التعلّم» يمدّ دروسك خارج القاعة.',
      'Your students are in several groups, their marks on loose sheets, and their parents keep asking? ECMS Pro organizes all of that for you, and the Learning plan takes your lessons beyond the room.'],
    blocks: [
      {
        key: 'students',
        title: ['كل طالب في صفحة واحدة', 'Every student on one page'],
        subtitle: ['تعرف عنه ما تحتاج إليه دون أن تبحث في الأوراق.', 'You know what you need about them without going through papers.'],
        rows: [
          {
            shot: 'feat.students.profile', device: 'phone',
            title: ['صفحة لكل طالب', 'A page for every student'],
            text: ['بياناته وولي أمره ومجموعاته وحضوره ودرجاته في مكان واحد، على الكمبيوتر أو الهاتف.', 'Their details, guardian, groups, attendance and marks in one place, on a computer or a phone.'],
            more: link('الطلاب', 'Students', '/features/students'),
          },
          {
            shot: 'feat.import-export.filters', device: 'desk',
            title: ['قائمة تصفّيها وتصدّرها', 'A list you filter and export'],
            text: ['ابحث بالاسم أو الكود أو رقم المحمول، وصفِّ القائمة وصدّرها إلى إكسل. وإن كان طلابك في ملف إكسل، فانقلهم منه بدل كتابتهم من جديد.',
              'Search by name, code or mobile number, then filter the list and export it to Excel. If your students are in an Excel file, bring them over from it instead of typing them again.'],
            more: link('الاستيراد والتصدير', 'Import and export', '/features/import-export'),
          },
        ],
      },
      {
        key: 'marks',
        title: ['الدرجات في مكانها', 'Marks where they belong'],
        subtitle: ['ترصدها مرة واحدة، فتُحسب وتظهر حيث تحتاج إليها.', 'You enter them once, and they are worked out and shown where you need them.'],
        rows: [
          {
            shot: 'feat.marks.scores', device: 'desk',
            title: ['التسميع والواجب في الكشف', 'Recitation and homework on the register'],
            text: ['خانتا التسميع والواجب لكل طالب حاضر في كشف الحصة، بالدرجة العظمى التي تحددها.', 'The recitation and homework boxes for every student present on the session register, out of the maximum you set.'],
            more: link('الدرجات ونتائج واتساب', 'Marks and WhatsApp results', '/features/marks'),
          },
          {
            shot: 'feat.marks.exam-sheet', device: 'desk',
            title: ['اختبارات تنشر نتائجها متى قررت', 'Exams you publish when you decide'],
            text: ['أنشئ الاختبار بتاريخه ودرجته العظمى، وارصد الدرجات، ثم انشر النتائج عند اعتمادها. ويظهر التقدير من ممتاز إلى ضعيف.',
              'Create the exam with its date and maximum, enter the scores, then publish the results when you approve them. The rating, from excellent to weak, shows beside them.'],
            more: link('دليل الدرجات والاختبارات', 'The marks and exams guide', '/help/marks/marks-exams-results'),
          },
        ],
      },
      {
        key: 'results',
        title: ['رابط نتائج لكل طالب', 'A results link for every student'],
        subtitle: ['بدل أن تجيب كل ولي أمر على حدة.', 'Instead of answering each parent on their own.'],
        rows: [
          {
            shot: 'feat.marks.results-phone', device: 'phone',
            title: ['يفتح دون تسجيل دخول', 'It opens without signing in'],
            text: ['صفحة خاصة لكل طالب: الحضور والتسميع والواجب والاختبارات المنشورة بالتقدير. ترسل رابطها عبر واتساب أو تطبعه.',
              'A private page for each student: attendance, recitation, homework and published exams with their ratings. You send its link on WhatsApp or print it.'],
          },
        ],
      },
      {
        key: 'parents',
        title: ['أولياء الأمور يعرفون قبل أن يسألوا', 'Parents know before they ask'],
        subtitle: ['رسائل جاهزة، وبوابة يتابع منها ولي الأمر إن فعّلتها.', 'Ready messages, and a portal for parents if you turn it on.'],
        rows: [
          {
            shot: 'feat.reminders.absences', device: 'phone',
            title: ['رسائل واتساب جاهزة', 'Ready WhatsApp messages'],
            text: ['رسالة غياب لكل غائب، ورسائل الدرجات لمجموعاتك، تُفتح في واتساب والرسالة مكتوبة، وتُرسل من رقمك. وتعدّل نصوصها بنفسك.',
              'An absence message for each absent student and marks messages for your groups open in WhatsApp already written, and leave from your number. You edit their text yourself.'],
            more: link('رسائل الغياب والمستحقات', 'Absence and dues messages', '/features/reminders'),
          },
          {
            shot: 'feat.portal.home-phone', device: 'phone',
            title: ['بوابة الطلاب وأولياء الأمور', 'The student and guardian portal'],
            text: ['إن فعّلتها، يدخل ولي الأمر برقم محموله ورمز تحقق يصله، فيرى الحضور والدرجات والنتائج المنشورة والمواعيد.',
              'If you turn it on, the parent signs in with their mobile number and a verification code they receive, and sees attendance, marks, published results and the schedule.'],
            more: link('بوابة الطلاب وأولياء الأمور', 'The student and guardian portal', '/features/portal'),
          },
        ],
      },
      {
        key: 'learn',
        title: ['علّم خارج القاعة في «باقة التعلّم»', 'Teach beyond the room with the Learning plan'],
        subtitle: ['«التعلّم» جزء من «باقة التعلّم» وحدها، وتجرّبه في التجربة المجانية.', '“Learning” is part of the Learning plan only, and you can try it in the free trial.'],
        rows: [
          {
            shot: 'feat.learning.course', device: 'desk',
            title: ['مقررات ودروس في بوابة طلابك', 'Courses and lessons in your students’ portal'],
            text: ['مقررات ودروس واختبارات إلكترونية في بوابة المركز، ودروس نصية بمعادلات رياضية وفيزيائية ورموز كيميائية. وتحدد من يدرس كل مقرر: كل الطلاب، أو مجموعة، أو صف دراسي، أو من دفع الشهر.',
              'Courses, lessons and online quizzes in your center’s portal, and text lessons with math, physics and chemistry formulas. You choose who studies each course: every student, a group, a grade, or those who paid the month.'],
            more: link('التعلّم الإلكتروني', 'Online learning', '/features/learning'),
          },
          {
            shot: 'feat.learning.quiz-take', device: 'phone',
            title: ['اختبارات تُصحَّح وحدها', 'Quizzes that grade themselves'],
            text: ['بنك أسئلة واختبارات إلكترونية بتصحيح تلقائي، ويدخل الطالب برقم محموله أو بكود الطالب ورقمه السري، ويتابع ولي الأمر تقدّم أبنائه ونتائجهم.',
              'A question bank and automatically graded online quizzes. Students sign in with their mobile number or with their student code and PIN, and guardians follow their children’s progress and results.'],
            more: link('هل تفكر في منصة خاصة بك؟', 'Thinking of your own platform?', '/blog/online-learning-platform-for-teachers'),
          },
        ],
      },
    ],
    pricing: {
      title: ['باقتان بسعر ثابت', 'Two plans at a flat price'],
      subtitle: ['كل ما في هذه الصفحة في «الباقة الأساسية» عدا «التعلّم»، فهو في «باقة التعلّم». ولا توجد رسوم على عدد الطلاب.',
        'Everything on this page is in the Basic plan except “Learning”, which is in the Learning plan. There are no per-student fees.'],
    },
    faq: [
      ['أعمل مدرسًا في جهة أخرى، فهل يمكنني فتح حساب لطلابي؟',
        'نعم. تنشئ حسابًا برقم محمولك، فتكون مالكه، ولا يرتبط بأنظمة الجهة التي تعمل فيها. ويسمّي النظام الحساب «مركزًا»، فاكتب في «اسم المركز» اسمك.',
        'I teach somewhere else. Can I open an account for my students?',
        'Yes. You create an account with your mobile number and own it, and it is not linked to the systems of where you work. The system calls the account a “center”, so write your name under “Center name”.'],
      ['يستخدم المركز الذي أدرّس فيه ECMS Pro، فماذا أرى؟',
        'يضيفك مالك المركز أو مديره مستخدمًا بدور «المدرس»، فترى مجموعاتك وحصصك ودرجات طلابك، ولا تظهر لك المستحقات ولا المدفوعات.',
        'The center where I teach uses ECMS Pro. What do I see?',
        'The center’s owner or administrator adds you as a user with the “Teacher” role: you see your own groups, sessions and your students’ marks, and dues and payments stay hidden from you.'],
      ['هل المقررات والاختبارات الإلكترونية في كل الباقات؟',
        'لا. «التعلّم» في «باقة التعلّم» وحدها. وتبدأ التجربة المجانية عليها 14 يومًا، فتجرّبه دون بيانات دفع، وعند الدفع تختار الباقة التي تناسبك. أما التسميع والواجب والاختبارات التي ترصد درجاتها ورابط النتائج ففي الباقتين.',
        'Are online courses and quizzes in every plan?',
        'No. “Learning” is in the Learning plan only. The 14-day free trial runs on it, so you can try it with no payment details, and when you pay you choose the plan that suits you. Recitation, homework, exams whose marks you enter and the results link are in both plans.'],
      ['هل يحمي ECMS Pro فيديوهات دروسي؟',
        'في «باقة التعلّم»، للفيديوهات التي ترفعها: فيديوهات مشفّرة لا تعمل خارج حساب الطالب، ومشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة، وعلامة مائية متحركة تكشف من سرّب الفيديو. لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، لكن العلامة المائية تكشف صاحب الحساب. أما دروس YouTube والمنصات الأخرى فتبقى على تلك المنصات، ويمكن مشاركة الفيديو غير المدرج برابطه هناك؛ فلا تضع فيها محتوى تريد قصره على طلابك.',
        'Does ECMS Pro protect my lesson videos?',
        'In the Learning plan, for the videos you upload: encrypted videos that do not play outside the student’s account, one device at a time and a limit on devices, and a moving watermark that reveals who leaked the video. Nothing can fully stop screen recording in a browser, and a screen can always be filmed with another phone, but the watermark reveals the account holder. Lessons from YouTube and other platforms stay on those platforms, and an unlisted video can be shared by its link there: do not put content there that must stay with your students.'],
      ['كم يكلفني؟',
        'سعر كل باقة ثابت للحساب، دون رسوم على عدد الطلاب، ولا يوجد سعر أقل للمدرس الواحد. تجد سعر الباقتين أعلى هذه الأسئلة وفي [صفحة الأسعار](/pricing).',
        'What does it cost me?',
        'Each plan has a flat price per account, with no per-student fees and no lower price for a single teacher. Both plans’ prices are above these questions and on the [pricing page](/pricing).'],
    ],
    guides: [
      { icon: 'graduation-cap', title: ['رابط نتائج الطالب لولي الأمر', 'A results link for parents'], text: ['كيف يعمل الرابط، وكيف ترسله.', 'How the link works and how to send it.'], href: '/blog/results-link-for-parents' },
      { icon: 'presentation', title: ['منصة تعليمية خاصة بالمدرس', 'A learning platform of your own'], text: ['ماذا تحتاج قبل أن تبدأ، وحدود حماية الفيديو.', 'What you need first, and the real limits of video protection.'], href: '/blog/online-learning-platform-for-teachers' },
      { icon: 'book-open', title: ['دليل «التعلّم» في باقة التعلّم', 'The “Learning” guide, in the Learning plan'], text: ['المقررات والاختبارات خطوة بخطوة.', 'Courses and quizzes, step by step.'], href: '/help/learning/learning' },
      { icon: 'calendar-days', title: ['تدير مجموعاتك الخاصة؟', 'Running your own groups?'], text: ['صفحة مدرسي الدروس الخصوصية.', 'The page for private tutors.'], href: '/features/private-tutors' },
    ],
    cta: ['جرّب ECMS Pro مع طلابك', 'Try ECMS Pro with your students'],
    seo: ['برنامج للمدرسين: الطلاب والدرجات وأولياء الأمور',
      'نظّم طلابك ودرجاتهم، وأرسل لكل طالب رابط نتائجه، وتواصل مع أولياء الأمور عبر واتساب. وفي باقة التعلّم مقررات ودروس واختبارات إلكترونية بتصحيح تلقائي.',
      'Software for teachers: students, marks, parents',
      'Organize your students and marks, send each a results link and message parents on WhatsApp. The Learning plan adds online courses and auto-graded quizzes.'],
  },

  /* ---------------------------------------------------------------- the owner of a tutoring center */
  {
    slug: 'tutoring-centers', key: 'acenter', order: 32, mock: 'pos', og: 'reception',
    title: ['مراكز الدروس الخصوصية', 'Tutoring centers'],
    h1: ['برنامج إدارة مراكز الدروس الخصوصية', 'Tutoring center management software'],
    lead: ['عدة مدرسين، وموظف استقبال يحصّل طوال اليوم، ومحاسب ينتظر أرقامًا صحيحة؟ يعطي ECMS Pro كلًّا منهم شاشته وصلاحياته، وترى أنت مركزك كله في نظرة واحدة.',
      'Several teachers, a receptionist collecting all day and an accountant waiting for correct figures? ECMS Pro gives each of them their own screen and permissions, and you see your whole center at a glance.'],
    blocks: [
      {
        key: 'desk',
        title: ['شاشة الاستقبال والإيصالات', 'The reception screen and receipts'],
        subtitle: ['يبدأ يوم مركز الدروس الخصوصية، أو ما يسمّيه كثيرون «السناتر»، عند الاستقبال.', 'A tutoring center’s day starts at the front desk.'],
        rows: [
          {
            shot: 'feat.reception.card', device: 'desk',
            title: ['بطاقة الطالب بعد المسح', 'The student’s card after a scan'],
            text: ['يمسح الموظف البطاقة، فتظهر المستحقات الآن والمتأخرات والرصيد وحصص اليوم، ويحصّل ويسجّل الحضور والدرجات من الشاشة نفسها.',
              'Staff scan the card: what is due now, overdue amounts, credit and today’s sessions show, and they collect and record attendance and marks on the same screen.'],
            more: link('شاشة الاستقبال والإيصالات', 'Reception screen and receipts', '/features/reception'),
          },
          {
            shot: 'feat.reception.receipt', device: 'desk',
            title: ['إيصال مرقّم لكل دفعة', 'A numbered receipt for every payment'],
            text: ['على طابعة حرارية 80 مم أو 58 مم أو على ورق A5، برمز QR يفتح نسخة الإيصال على هاتف ولي الأمر.', 'On an 80 mm or 58 mm thermal printer or on A5 paper, with a QR code that opens a copy on the parent’s phone.'],
          },
          {
            shot: 'feat.reception.summary', device: 'desk',
            title: ['ملخص اليوم لكل موظف', 'Today’s summary for each staff member'],
            text: ['ما حصّله كل موظف اليوم بطرق الدفع، والمسترد والصافي وأرقام الإيصالات، يطبعه عند الإغلاق.', 'What each staff member collected today by payment method, with refunds, the net and the receipt numbers, printed at closing.'],
            more: link('دليل تجهيز شاشة الاستقبال', 'The reception setup guide', '/help/reception/set-up-reception-screen'),
          },
        ],
      },
      {
        key: 'roles',
        title: ['من يرى المال في مركزك؟', 'Who sees the money at your center?'],
        subtitle: ['أنت من يحدد، ولكل مستخدم حسابه.', 'You decide, and every user has their own account.'],
        rows: [
          {
            shot: 'feat.roles.roles', device: 'desk',
            title: ['ستة أدوار تعدّل صلاحياتها', 'Six roles whose permissions you edit'],
            text: ['المالك ومدير المركز والسكرتير والمحاسب والمدرس والمساعد. في الأدوار الافتراضية يحصّل السكرتير ولا يسترد، ويتولى المحاسب الاسترداد والتقارير المالية، ولا يصل المساعد إلى المبالغ.',
              'Owner, administrator, secretary, accountant, teacher and assistant. In the default roles the secretary collects but does not refund, the accountant handles refunds and financial reports, and the assistant has no access to amounts.'],
            more: link('الأدوار والصلاحيات', 'Roles and permissions', '/features/roles'),
          },
          {
            shot: 'feat.roles.teacher-view', device: 'desk',
            title: ['المدرس يرى مجموعاته فقط', 'A teacher sees their own groups only'],
            text: ['حصصه وطلابه ودرجاتهم، بقائمة جانبية مختصرة، ولا يظهر له أي مبلغ مهما كانت صلاحيات دوره.', 'Their sessions, students and marks, with a short side menu and no amounts, whatever their role grants.'],
          },
        ],
      },
      {
        key: 'accounts',
        title: ['«الحسابات»: قيود تُسجَّل وحدها', '“Accounting”: entries that post themselves'],
        subtitle: ['يجد محاسبك القيود مسجلة من كل عملية، بدل دفتر يجمعه آخر الشهر.', 'Your accountant finds the entries posted from every operation, instead of a notebook added up at the end of the month.'],
        rows: [
          {
            shot: 'feat.accounting.pos-shift', device: 'desk',
            title: ['وردية الصندوق في الاستقبال', 'Cash shifts at the front desk'],
            text: ['يفتح الموظف ورديته برصيد البداية ويغلقها بعدّ النقدية، فيحسب النظام المتوقع ويسجل الزيادة أو العجز. وتُسجَّل المصروفات بحد يومي لكل كاشير، وتعتمد ما يتجاوزه.',
              'Staff open their shift with a starting balance and close it by counting the cash; the system works out what is expected and records any excess or shortage. Expenses are recorded with a daily limit per cashier, and you approve what goes beyond it.'],
            more: link('وردية الصندوق', 'Cash shifts', '/help/accounting/cash-shifts'),
          },
          {
            shot: 'feat.accounting.income-statement', device: 'desk',
            title: ['قيود تلقائية وتقارير جاهزة', 'Automatic entries and ready reports'],
            text: ['كل تحصيل واسترداد ومصروف يُسجَّل قيدًا مزدوجًا تلقائيًا، ومعها قائمة الدخل وميزان المراجعة والميزانية.',
              'Every payment, refund and expense posts a double entry automatically, with the income statement, the trial balance and the balance sheet ready.'],
            more: link('الحسابات', 'Accounting', '/features/accounting'),
          },
        ],
      },
      {
        key: 'today',
        title: ['مركزك كله في نظرة واحدة', 'Your whole center at a glance'],
        subtitle: ['دون أن تسأل أحدًا.', 'Without asking anyone.'],
        rows: [
          {
            shot: 'feat.dashboard.home', device: 'desk',
            title: ['الصفحة الرئيسية لمالك المركز', 'The owner’s home page'],
            text: ['الطلاب المستمرون وحصص اليوم ونسبة الحضور والمحصَّل والمتأخرات، وأكثر الطلاب تأخرًا في السداد.', 'Active students, today’s sessions, the attendance rate, collections and overdue amounts, and the students most behind on fees.'],
            more: link('لوحة المتابعة', 'Dashboard', '/features/dashboard'),
          },
          {
            shot: 'feat.groups-schedules.teachers', device: 'desk',
            title: ['المدرسون والمجموعات والقاعات', 'Teachers, groups and rooms'],
            text: ['لكل مجموعة مدرسها ومادتها وصفها وقاعتها ومواعيدها وسعتها، وقائمة انتظار عند اكتمالها.', 'Each group has its teacher, subject, grade, room, schedule and capacity, with a waitlist once it is full.'],
            more: link('المجموعات والمواعيد', 'Groups and schedules', '/features/groups-schedules'),
          },
        ],
      },
      {
        key: 'books',
        title: ['الكتب والمذكرات من الاستقبال', 'Books and handouts at the front desk'],
        subtitle: ['بيع وتسليم ومخزون في الشاشة نفسها.', 'Sales, hand-overs and stock on the same screen.'],
        rows: [
          {
            shot: 'feat.books.pos', device: 'desk',
            title: ['بيع ونسخ مجانية', 'Sales and free copies'],
            text: ['أصناف برموزها الشريطية، واستلام البضاعة والجرد، والبيع أو تسليم النسخ المجانية لطلاب مجموعاتك من شاشة الاستقبال.',
              'Items with barcodes, receiving goods and stock counts, and selling or handing free copies to your groups’ students at the reception.'],
            more: link('الكتب والمذكرات', 'Books and handouts', '/features/books'),
          },
        ],
      },
      {
        key: 'online',
        title: ['موقع لمركزك وبوابة لأولياء الأمور', 'A website for your center and a portal for parents'],
        subtitle: ['يجدك أولياء الأمور، ويتابعون أبناءهم دون مكالمة.', 'Parents find you, and follow their children without a call.'],
        rows: [
          {
            shot: 'feat.center-website.public', device: 'desk',
            title: ['موقع من بيانات النظام', 'A website from your system’s data'],
            text: ['المجموعات ومواعيدها والمدرسون ونموذج يصلك طلب التحاق، بأربعة تصاميم، وبرابط مركزك أو نطاقك الخاص.',
              'Courses, schedules, teachers and a form that reaches you as an inquiry, in four designs, on your center’s address or your own domain.'],
            more: link('موقع المركز', 'Center website', '/features/center-website'),
          },
          {
            shot: 'feat.portal.home-phone', device: 'phone',
            title: ['بوابة الطلاب وأولياء الأمور', 'The student and guardian portal'],
            text: ['إن فعّلتها، يدخل ولي الأمر برقم محموله ورمز تحقق يصله، فيرى الحضور والدرجات والنتائج المنشورة والمواعيد، والمستحقات والإيصالات إن أردت.',
              'If you turn it on, the parent signs in with their mobile number and a verification code they receive, and sees attendance, marks, published results and the schedule, and dues and receipts if you choose.'],
            more: link('بوابة الطلاب وأولياء الأمور', 'The student and guardian portal', '/features/portal'),
          },
        ],
      },
    ],
    pricing: {
      title: ['سعر ثابت لكل مركز', 'A flat price per center'],
      subtitle: ['لا يتغير السعر بعدد الطلاب. وكل ما في هذه الصفحة في الباقتين، وتضيف «باقة التعلّم» إليها المقررات والاختبارات الإلكترونية.',
        'The price does not change with the number of students. Everything on this page is in both plans; the Learning plan adds online courses and quizzes.'],
    },
    faq: [
      ['ما الأجهزة التي يحتاجها الاستقبال؟',
        'كمبيوتر، وطابعة إيصالات حرارية 80 مم أو 58 مم أو طابعة عادية بورق A5، وقارئ رموز USB. وبدل القارئ يمكن المسح بكاميرا الهاتف أو الجهاز اللوحي أو الكمبيوتر المحمول، على الرابط الآمن في أحدث إصدار من Chrome أو Safari، ويبقى القارئ أسرع في الزحام.',
        'What hardware does the front desk need?',
        'A computer, an 80 mm or 58 mm thermal receipt printer or an ordinary printer with A5 paper, and a USB scanner. Instead of the scanner you can scan with the camera of a phone, tablet or laptop, over the secure link in a current Chrome or Safari; a scanner stays faster at busy times.'],
      ['هل يرى المدرسون حسابات المركز؟',
        'لا. يرى المدرس مجموعاته وحصصه ودرجات طلابه فقط، ولا تظهر له المستحقات ولا المدفوعات ولا «الحسابات»، مهما كانت صلاحيات دوره.',
        'Do teachers see the center’s accounts?',
        'No. A teacher sees their own groups, sessions and students’ marks only; dues, payments and “Accounting” stay hidden from them, whatever their role grants.'],
      ['هل يحسب النظام نسبة المدرس أو مرتبه؟',
        'لا. يمكنك تسجيل نوع النسبة وقيمتها في صفحة المدرس للرجوع إليهما، لكن النظام لا يحسب منهما مبالغ، ولا يصرف مستحقات المدرسين، ولا يدير المرتبات.',
        'Does the system work out a teacher’s share or salary?',
        'No. You can record the share type and value on the teacher’s page for reference, but the system calculates no amounts from them, does not settle teachers’ dues and does not run payroll.'],
      ['هل يدعم أكثر من فرع؟',
        'لكل مركز حساب مستقل برابطه وقاعدة بياناته، ولا يجمع الحساب الواحد عدة فروع. فإذا كان لديك أكثر من فرع، [فتواصل معنا](/contact) لنبحث ما يناسبك.',
        'Does it support more than one branch?',
        'Each center has its own account, with its own address and database, and one account does not combine several branches. If you have more than one branch, [contact us](/contact) to see what suits you.'],
      ['هل يتغير السعر بعدد الطلاب أو المستخدمين؟',
        'لا. سعر كل باقة ثابت لكل مركز، مهما كان عدد طلابه ومستخدميه، وتجد السعر أعلى هذه الأسئلة وفي [صفحة الأسعار](/pricing).',
        'Does the price change with students or users?',
        'No. Each plan has a flat price per center, whatever its number of students and users; the price is above these questions and on the [pricing page](/pricing).'],
    ],
    guides: [
      { icon: 'clipboard-check', title: ['دليل إدارة مركز الدروس الخصوصية', 'How to run a private tutoring center'], text: ['من أول مجموعة إلى آخر الشهر.', 'From the first group to the end of the month.'], href: '/blog/private-tutoring-center-guide' },
      { icon: 'shield-check', title: ['إدارة فريق المركز', 'Running the center’s team'], text: ['من يفعل ماذا، ومن يرى ماذا.', 'Who does what, and who sees what.'], href: '/blog/running-the-center-team' },
      { icon: 'calculator', title: ['حسابات المركز التعليمي', 'A center’s accounts'], text: ['القيود والوردية والتقارير.', 'Entries, shifts and reports.'], href: '/blog/accounting-for-education-centers' },
      { icon: 'user-round', title: ['تعمل وحدك؟', 'Working on your own?'], text: ['صفحة مدرسي الدروس الخصوصية.', 'The page for private tutors.'], href: '/features/private-tutors' },
    ],
    cta: ['جرّب ECMS Pro في مركزك', 'Try ECMS Pro at your center'],
    seo: ['برنامج إدارة مراكز الدروس الخصوصية',
      'لمالك مركز فيه عدة مدرسين: شاشة استقبال وإيصالات، وأدوار تحدد من يرى المال، وحسابات بقيود تلقائية، وكتب ومذكرات، وموقع وبوابة لأولياء الأمور. جرّبه 14 يومًا.',
      'Tutoring center management software',
      'For owners with several teachers: a front desk screen and receipts, roles that decide who sees money, automatic accounts, books, a website and a parent portal.'],
  },
];

export const AUDIENCE_PAGES: SeedPage[] = AUDIENCES.map(audiencePage);

/**
 * The three pages' cards (the home page's and /features' audience blocks): icon, slug, title, text, and the link's words,
 * each page's primary search term (K51–K53).
 */
export const AUDIENCE_CARDS: readonly { icon: string; slug: string; title: Pair; text: Pair; link: Pair }[] = [
  { icon: 'user-round', slug: 'private-tutors', title: AUDIENCES[0]!.title, text: ['تدير مجموعاتك بنفسك من هاتفك، دون موظفين ودون قارئ رموز.', 'You run your own groups from your phone, with no staff and no scanner.'], link: ['برنامج لمدرسي الدروس الخصوصية', 'Software for private tutors'] },
  { icon: 'graduation-cap', slug: 'teachers', title: AUDIENCES[1]!.title, text: ['تنظّم طلابك ودرجاتهم، وتعلّمهم خارج القاعة في باقة التعلّم.', 'You organize your students and their marks, and teach beyond the room with the Learning plan.'], link: ['برنامج للمدرسين', 'Software for teachers'] },
  { icon: 'users', slug: 'tutoring-centers', title: AUDIENCES[2]!.title, text: ['عدة مدرسين وموظف استقبال ومحاسب، ولكل منهم شاشته وصلاحياته.', 'Several teachers, a receptionist and an accountant, each with their own screen and permissions.'], link: ['برنامج إدارة مراكز الدروس الخصوصية', 'Tutoring center management software'] },
];
