# Arabic lint for the copy deck and the M1.1 mocks (docs/ARABIC-STYLE.md). Usage: python3 docs/design/copy/lint.py
# (exit 1 on a finding; seo.py runs it too). CI's scripts/test/arabic-lint.spec.ts (p1-0) scans only the i18n files and
# the CMS seed, so until C1b turns this deck into apps/api/src/cms/seed/** this script is what keeps it clean:
#  - the same three rule sets as that spec (colloquial words, the glossary's «Avoid» words, hamza errors), kept in step
#    by hand: whole words, with the usual proclitics و ف ب ل ك;
#  - the SaaS rows of the glossary: the center's subscription is «اشتراك المركز», never «الاشتراك» alone (that is a
#    group enrollment); the lifecycle words are «مهلة السداد»، «للقراءة فقط»، «مغلق / يُغلق»;
#  - app texts (the signup wizard) say «الفترة التجريبية»; «تجربتك المجانية» stays a marketing CTA.
# A line that must keep a flagged word goes in ALLOW with the reason.
import pathlib, re, sys

AR = '؀-ۿ'

COLLOQUIAL = ['مش', 'ده', 'دي', 'اللي', 'عايز', 'عايزة', 'لسه', 'إيه', 'ايه', 'فين', 'كده', 'دلوقتي', 'النهارده', 'بكرة', 'امبارح',
              'تاني', 'تانية', 'عشان', 'علشان', 'مفيش', 'خلاص', 'برضه', 'برضو', 'كمان', 'إزاي', 'ازاي', 'زي', 'بتاع', 'بتاعة', 'هيتم',
              'هيكون', 'هتكون', 'بيتم', 'اتلغى', 'اتحفظ', 'ياريت', 'معلش']
AVOID = ['السنتر', 'السناتر', 'سنتر', 'الجوال', 'الموبايل', 'موبايل', 'الباسورد', 'كلمة السر', 'الفلاتر', 'الشيت', 'الكورس', 'الكورسات', 'اللينك',
         'اللوجو', 'السيرفر', 'السيستم', 'الباركود', 'الكيوسك', 'غايب', 'ميعاد', 'الإنستانس', 'الهوم ورك', 'الامتحان',
         # site terms (copy/README.md)
         'الكوكيز', 'ديمو', 'الديمو', 'التريال', 'السيلز', 'الليد', 'البلان']
HAMZA = ['اضافة', 'الاضافة', 'الغاء', 'الالغاء', 'اعادة', 'ارسال', 'الارسال', 'اعدادات', 'الاعدادات', 'انشاء', 'اخرى', 'الاسبوع', 'اسبوع',
         'اكثر', 'اقل', 'اول', 'الاول', 'الى', 'اذا', 'ايضا', 'ايضًا', 'إسم', 'الإسم', 'إستيراد', 'إستخدام', 'إختيار', 'إنتظار', 'إشتراك',
         'إستعادة', 'إنتهى', 'إنتهت', 'إستمرار', 'إتصال', 'الإتصال', 'إستخراج']
BARE = {'مش', 'ده', 'دي', 'زي'}  # a proclitic makes these correct MSA («لدي»، «بزي»، «ودي»)

def word(w, proclitics=True):
    pre = '' if w in BARE or not proclitics else '(?:[وفبلك]{0,2})'
    return re.compile(f'(?<![{AR}]){pre}{w.replace(" ", r"\s+")}(?![{AR}])')

RULES = [(f'colloquial «{w}»', word(w)) for w in COLLOQUIAL] + [(f'glossary «{w}»', word(w)) for w in AVOID] + \
        [(f'hamza «{w}»', word(w)) for w in HAMZA] + [
    # «الاشتراك» / «الاشتراكات» alone (also «بالاشتراك»، «للاشتراك»، «والاشتراك»): a group enrollment, never the SaaS subscription
    ('«الاشتراك» alone → «اشتراك المركز» (or «الدفع الشهري / السنوي»)', re.compile(f'(?<![{AR}])[وفبك]?(?:ال|لل)اشتراك(?:ات)?(?![{AR}])')),
    ('grace period → «مهلة السداد»', re.compile(f'(?<![{AR}])(?:فترة|مدة) (?:ال)?سماح(?![{AR}])')),
    ('locked → «يُغلق / مغلق»', re.compile(f'(?<![{AR}])[وف]?(?:يُقفل|يقفل|الإقفال|إقفال|مقفل)(?![{AR}])')),
    ('view only → «للقراءة فقط»', re.compile(f'(?<![{AR}])(?:ال|لل)?عرض فقط')),
]
# the signup wizard is app text: «الفترة التجريبية» (docs/ARABIC-STYLE.md glossary), «تجربتك المجانية» only in its CTA headline
APP_FILES = {'signup.md'}
APP_RULES = [('app text: free trial → «الفترة التجريبية»', re.compile(f'(?<![{AR}])(?:ال)?تجربة (?:ال)?مجانية|تجربتكم المجانية'))]

# (file name, phrase on the line) → reason
ALLOW = {
    ('*', 'الاشتراك الآن'): 'the subscribe button of the app (ARABIC-STYLE glossary: «الاشتراك الآن»)',
    ('*', '«إلغاء الاشتراك»'): 'the cancel button of «اشتراك المركز» (apps/web/public/i18n/subscription: cancel.button), quoted as the app shows it',
    ('*', '«الإبقاء على الاشتراك»'): 'the keep button of «اشتراك المركز» (apps/web/public/i18n/subscription: cancel.keep), quoted as the app shows it',
    ('*', '«تاريخ بداية الاشتراك»'): 'the enroll dialog field of a group (apps/web/public/i18n/groups: enroll.startDate) — a group enrollment, which the glossary calls «الاشتراك»',
    ('*', '«الاشتراك التلقائي في المنصة»'): 'the LMS settings switch (apps/web/public/i18n/lms: enabled), quoted as the app shows it — a learning-platform enrollment, not the center’s subscription',
    ('*', '«إقفال الفترة»'): 'the accounting screen of that name (apps/web/public/i18n/accounting: the period lock, ACC-2), quoted as the app shows it — the closing of a financial period, not a center’s subscription',
    ('*', '«الاشتراكات»'): 'the menu item «الطلاب» ← «الاشتراكات» and its import list (apps/web/public/i18n: nav.enrollments) — group enrollments, quoted as the app shows them',
    ('*', 'غير المسددة للاشتراكات المستمرة من التاريخ الجديد'): 'the note of «تعديل جماعي» on enrollments (apps/web/public/i18n/engine: list.massEditDuesNote), quoted as the app shows it — group enrollments',
    ('*', 'إقفال الفترة'): 'the accounting screen of that name (apps/web/public/i18n/accounting: lock.title; nav.periodLock, ACC-2) — the closing of a financial period, not a center’s subscription',
    ('*', '«إقفال الفترات المحاسبية»'): 'the permission acc:close (packages/shared/src/perms.ts), quoted as the app shows it',
    ('*', '«إقفال حتى هذا التاريخ»'): 'the button of «إقفال الفترة» (i18n accounting: lock.lock), quoted as the app shows it',
    ('*', '«إقفال حتى تاريخ»'): 'the card of «إقفال الفترة» (i18n accounting: lock.lockTitle), quoted as the app shows it',
    ('*', '«تاريخ الإقفال»'): 'a field of «إقفال الفترة» (i18n accounting: lock.date), quoted as the app shows it',
    ('*', '«سجل الإقفال»'): 'the history of «إقفال الفترة» (i18n accounting: lock.history), quoted as the app shows it',
    ('*', '«إلغاء الإقفال»'): 'the button of «إقفال الفترة» (i18n accounting: lock.clear), quoted as the app shows it',
    # SEO-D (owner decision O1 (b), 2026-10-29; seo-keywords.md §10): a FEW quoted mentions of the colloquial searched phrase,
    # only in the home FAQ and the pillar post — the words people type into a search engine, quoted as their words, never
    # as the site's own term (the site says «المركز»); nowhere else
    ('home.md', 'كثيرون يسمّونه «برنامج السنتر»'): 'the home FAQ «هل يصلح ECMS Pro لإدارة مركز الدروس الخصوصية؟»: the searched phrase (K01), quoted (O1)',
    ('15-private-tutoring-center-guide.md', 'يسمّيه كثيرون «برنامج السنتر»'): 'the pillar post’s intro: the searched phrase (K01, K23), quoted (O1)',
    # 2026-10-30: «السناتر» joined AVOID, so a new use cannot slip in; the four quoted mentions the posts already had, on record
    ('04-whatsapp-business.md', 'عن «برنامج إدارة السناتر» لسبب'): 'post 04: the searched phrase, quoted (already published)',
    ('11-choosing-a-center-management-system.md', 'تبحث عن «برنامج إدارة السناتر» تجد'): 'post 11: the searched phrase, quoted (already published)',
    ('13-accounting-for-education-centers.md', 'تحت «تنظيم حسابات السناتر»'): 'post 13: the searched phrase, quoted (already published)',
    ('15-private-tutoring-center-guide.md', 'أو «سيستم السناتر»'): 'the pillar post: the searched phrase beside «برنامج السنتر», quoted (already published)',
    # 2026-10-30: the audience pages, exactly one quoted mention on each (O1 again), never in a title or an h1
    ('audiences.md', 'ما يسمّيه كثيرون «السنتر»'): '/features/private-tutors, its first question: the word tutors search with (K51), quoted (O1)',
    ('audiences.md', 'ما يسمّيه كثيرون «السناتر»'): '/features/tutoring-centers, the subtitle of its first section: the word owners search with (K53), quoted (O1)',
}

def lint(root):
    root = pathlib.Path(root)
    targets = [p for p in sorted(root.rglob('*.md')) if p.name != 'README.md']
    targets += sorted((root.parent / 'mock').glob('*.html'))
    out = []
    for p in targets:
        rules = RULES + (APP_RULES if p.name in APP_FILES else [])
        for n, line in enumerate(p.read_text(encoding='utf8').splitlines(), 1):
            if not re.search(f'[{AR}]', line):
                continue
            for label, rx in rules:
                for m in rx.finditer(line):
                    if any((f in ('*', p.name)) and phrase in line and m.group(0) in phrase for (f, phrase) in ALLOW):
                        continue
                    out.append(f'{p.relative_to(root.parent)}:{n}: {label}: …{line[max(0, m.start() - 30):m.end() + 30]}…')
    return out

if __name__ == '__main__':
    here = pathlib.Path(__file__).resolve().parent
    found = lint(sys.argv[1] if len(sys.argv) > 1 else here)
    print('\n'.join(found) or 'arabic lint: clean')
    sys.exit(1 if found else 0)
