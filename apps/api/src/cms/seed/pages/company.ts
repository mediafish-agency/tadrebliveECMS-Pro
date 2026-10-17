/**
 * «من نحن» (`/about`), «احجز عرضًا توضيحيًا» (`/demo`) and «تواصل معنا» (`/contact`), with the copy of
 * docs/design/copy/about.md and demo-contact.md (which mirror this file). The forms are `lead-form` blocks (fields,
 * validation and the WhatsApp line are site-kit's, docs/SAAS-DESIGN.md §5.1); the contact channels come from the
 * `contact` global (the sales WhatsApp and phone, owner decision 2026-10-16; no email, no hours). The company facts
 * (legal name, register, tax ID, address) are the owner's to add.
 */
import { BOOK_DEMO, START_TRIAL, ctaBand, l, md, noText, pageHero, section, seo } from '../kit.js';
import type { SeedPage } from '../types.js';

const belief = (icon: string, titleAr: string, textAr: string, titleEn: string, textEn: string) => ({
  icon, title: l(titleAr, titleEn), text: l(textAr, textEn), link: null, bullets: [],
});

export const ABOUT_PAGE: SeedPage = {
  slug: 'about',
  kind: 'about',
  title: l('من نحن', 'About us'),
  nav: { header: false, footer: true, order: 20 },
  langs: ['ar', 'en'],
  legalVersion: null,
  doc: {
    sections: [
      section('abouthero', 'hero', 'centered', pageHero(
        l('صنعنا ECMS Pro للمراكز التعليمية في مصر', 'We built ECMS Pro for education centers in Egypt'),
        l('المركز التعليمي يعمل بإيقاع خاص: حصص متتالية، وطلاب يدخلون ويخرجون كل ساعة، ومدفوعات شهرية، وأولياء أمور ينتظرون أخبار أبنائهم. صممنا ECMS Pro لهذا الإيقاع تحديدًا.',
          'An education center has a rhythm of its own: back-to-back sessions, students coming and going every hour, monthly fees and parents waiting for news of their children. ECMS Pro is designed for exactly that rhythm.'),
      ), { band: 'paper' }),
      section('aboutbeliefs', 'feature-grid', 'plain', {
        title: l('ما نؤمن به', 'What we believe'),
        subtitle: noText(),
        columns: 3,
        items: [
          belief('languages', 'العربية أولًا', 'كل شاشة صُممت بالعربية من اليمين إلى اليسار، بلغة عربية فصحى بمصطلحات يعرفها المصريون: رقم المحمول، وولي الأمر، والرقم القومي. والإنجليزية متاحة لمن يفضلها.',
            'Arabic first', 'Every screen was designed in Arabic, right to left, in formal Arabic with the terms Egyptians use: mobile number, guardian, national ID. English is there for those who prefer it.'),
          belief('scan-line', 'السرعة عند الاستقبال', 'أكثر لحظات المركز ازدحامًا تكون عند الباب. لذلك يكفي مسح البطاقة لتسجيل الحضور، وتكفي ثوانٍ للتحصيل وطباعة الإيصال.',
            'Speed at the front desk', 'The busiest moments happen at the door. So a card scan is enough to check a student in, and a few seconds are enough to collect and print the receipt.'),
          belief('receipt-text', 'المال واضح ودقيق', 'لكل إيصال رقم، ولكل مبلغ أثر، ولا تُسجَّل الدفعة مرتين حتى لو انقطع الاتصال. والمدرس لا يرى المبالغ.',
            'Money that is clear and exact', 'Every receipt has a number, every amount leaves a trace, and a payment is never recorded twice, even if the connection drops. Teachers never see the money.'),
          belief('users', 'ولي الأمر شريك', 'رسالة الغياب، ودرجات الحصة، ونتيجة الاختبار من رقم المركز، ورابط نتائج وبوابة يتابع منهما ولي الأمر أبناءه على هاتفه.',
            'Parents are partners', 'Absence messages, session marks and exam results from the center’s own number, plus a results link and a portal parents follow on their phones.'),
          belief('message-circle', 'المركز يتكلم برقمه', 'رسائل أولياء الأمور تخرج من رقم المركز، وتعود ردودهم إلى صندوق واحد يراه فريقه، لا إلى هواتف الموظفين الشخصية.',
            'The center speaks with its own number', 'Messages to parents leave from the center’s number, and their replies come back to one inbox the team shares, not to the staff’s personal phones.'),
          belief('database', 'بياناتك لك', 'قاعدة بيانات مستقلة لكل مركز، ونسخ احتياطية يومية، وتصدير لأي قائمة في أي وقت، ولا نحذف بيانات أي مركز تلقائيًا.',
            'Your data is yours', 'A separate database for every center, daily backups, export of any list at any time, and we never delete a center’s data automatically.'),
        ],
      }, { band: 'white' }),
      section('aboutwork', 'rich-text', 'narrow', {
        body: l(
          md(
            '## نبنيه مع المراكز التي تستخدمه',
            '',
            'يعمل ECMS Pro اليوم في مراكز تعليمية في مصر، ومعظم ما فيه جاء من طلباتها: شاشة الاستقبال، والحضور الذاتي، والدرجات ورسائلها، والاسترداد. ونواصل إضافة ما يجعل يوم المركز أسهل.',
            '',
            'ECMS Pro من tadreb.live، ويرتبط بالمنصات التعليمية على tadreb.live، فيشترك الطالب في دورة الشهر تلقائيًا عند سداده.',
            '',
            'وأضفنا مؤخرًا واتساب للأعمال من رقم المركز، ومحادثات واتساب، وموقعًا لكل مركز، وبوابة لأولياء الأمور، وكلها مشمولة في الباقة نفسها.',
          ),
          md(
            '## Built with the centers that use it',
            '',
            'ECMS Pro already runs in education centers in Egypt, and most of what is in it came from their requests: the reception screen, self check-in, marks and their messages, refunds. We keep adding what makes a center’s day easier.',
            '',
            'ECMS Pro is part of tadreb.live and connects to learning sites on tadreb.live, so a student is enrolled in the month’s course automatically once it is paid.',
            '',
            'We recently added WhatsApp Business from the center’s own number, WhatsApp chats, a website for every center and a portal for parents, all included in the same plan.',
          ),
        ),
      }, { band: 'paper' }),
      section('aboutcta', 'cta-band', 'contrast', ctaBand(
        l('شاهد ECMS Pro في مركزك', 'See ECMS Pro at your center'),
        l('ابدأ تجربة مجانية لمدة 14 يومًا، أو احجز عرضًا توضيحيًا مع فريقنا.', 'Start a 14-day free trial, or book a demo with our team.'),
        START_TRIAL(),
        BOOK_DEMO(),
      )),
    ],
    seo: seo(
      'من نحن',
      'صنعنا ECMS Pro للمراكز التعليمية في مصر: عربي أولًا، وسريع عند الاستقبال، وواضح في المال، ويتواصل مع ولي الأمر من رقم المركز.',
      'About us',
      'We built ECMS Pro for education centers in Egypt: Arabic first, fast at the front desk, clear about money, and in touch with parents from the center’s number.',
    ),
  },
};

const seeItem = (icon: string, ar: string, en: string) => ({ icon, title: l(ar, en), text: noText(), link: null, bullets: [] });

export const DEMO_PAGE: SeedPage = {
  slug: 'demo',
  kind: 'demo',
  title: l('احجز عرضًا توضيحيًا', 'Book a demo'),
  nav: { header: false, footer: true, order: 22 },
  langs: ['ar', 'en'],
  legalVersion: null,
  doc: {
    sections: [
      section('demohero', 'hero', 'centered', pageHero(
        l('احجز عرضًا توضيحيًا', 'Book a demo'),
        l('خلال 30 دقيقة نعرض عليك النظام على بيانات مركز تجريبي، ونجيب عن أسئلتك، ونساعدك على تجهيز مركزك. العرض مجاني ودون أي التزام.',
          'In 30 minutes we walk you through the system on a sample center, answer your questions and help you plan your setup. Free, with no commitment.'),
      ), { band: 'paper' }),
      // the form is the page's one primary action (site-kit draws the fields of docs/design/copy/demo-contact.md)
      section('demoform', 'lead-form', 'card', {
        form: 'demo',
        title: noText(),
        text: noText(),
        submitLabel: l('إرسال الطلب', 'Send request'),
        successText: l('سيتواصل معك فريق المبيعات على رقم {{phone}} لتحديد موعد العرض.', 'Our sales team will call {{phone}} to arrange your demo.'),
      }, { band: 'paper' }),
      section('demowhat', 'feature-grid', 'plain', {
        title: l('ماذا ستشاهد', 'What you will see'),
        subtitle: noText(),
        columns: 3,
        items: [
          seeItem('clipboard-check', 'كشف الحضور والحضور الذاتي بالبطاقة', 'Attendance and card self check-in'),
          seeItem('scan-line', 'شاشة الاستقبال والتحصيل وطباعة الإيصال', 'The reception screen, collecting and printing receipts'),
          seeItem('banknote', 'خطط الدفع والأقساط والمتأخرات', 'Payment plans, installments and overdue amounts'),
          seeItem('message-circle', 'الدرجات ورسائل واتساب لأولياء الأمور', 'Marks and WhatsApp messages to parents'),
          seeItem('file-spreadsheet', 'استيراد طلابك من إكسل', 'Importing your students from Excel'),
          seeItem('messages-square', 'واتساب للأعمال ومحادثات واتساب', 'WhatsApp Business and WhatsApp chats'),
          seeItem('globe', 'موقع المركز وبوابة أولياء الأمور', 'The center website and the parent portal'),
        ],
      }, { band: 'white' }),
    ],
    seo: seo(
      'احجز عرضًا توضيحيًا',
      'عرض مجاني لمدة 30 دقيقة نعرض فيه النظام على بيانات مركز تجريبي، ونساعدك على تجهيز مركزك.',
      'Book a demo',
      'A free 30-minute walkthrough of the system on a sample center, with help planning your setup.',
    ),
  },
};

export const CONTACT_PAGE: SeedPage = {
  slug: 'contact',
  kind: 'contact',
  title: l('تواصل معنا', 'Contact us'),
  nav: { header: false, footer: true, order: 21 },
  langs: ['ar', 'en'],
  legalVersion: null,
  doc: {
    sections: [
      section('contacthero', 'hero', 'centered', pageHero(
        l('تواصل معنا', 'Contact us'),
        l('لسؤال عن النظام أو الأسعار أو اشتراك مركزك، تواصل معنا عبر واتساب أو الهاتف، أو اكتب لنا وسنرد عليك في أقرب وقت.',
          'For a question about the system, pricing or your center’s subscription, reach us on WhatsApp or by phone, or write to us and we will reply as soon as we can.'),
      ), { band: 'paper' }),
      section('contactform', 'lead-form', 'card', {
        form: 'contact',
        title: noText(),
        text: noText(),
        submitLabel: l('إرسال', 'Send'),
        successText: l('شكرًا لتواصلك معنا. سنرد عليك في أقرب وقت.', 'Thank you for getting in touch. We will reply as soon as we can.'),
      }, { band: 'paper' }),
      section('contacthelp', 'rich-text', 'narrow', {
        body: l(
          'إن كنت مستخدمًا لمركز قائم وتحتاج إلى مساعدة في النظام، فابدأ ب[مركز المساعدة](/help)، أو اطلب من مالك المركز التواصل معنا.',
          'If you work at a center already using ECMS Pro and need help, start with the [help center](/help), or ask your center’s owner to contact us.',
        ),
      }, { band: 'white' }),
    ],
    seo: seo(
      'تواصل معنا',
      'لسؤال عن النظام أو الأسعار أو اشتراك مركزك، تواصل مع فريق ECMS Pro عبر النموذج أو واتساب.',
      'Contact us',
      'Questions about the system, pricing or your center’s subscription? Reach the ECMS Pro team by form or WhatsApp.',
    ),
  },
};
