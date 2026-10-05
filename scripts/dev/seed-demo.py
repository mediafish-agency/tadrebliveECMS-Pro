#!/usr/bin/env python3
"""Seed a local center with realistic data through the real API (hooks, codes, plans, billing all apply).
Usage: python3 scripts/dev/seed-demo.py <slug> <owner-login> <password> [api=http://127.0.0.1:3300]"""
import json, sys, uuid, urllib.request, datetime, pathlib
slug, login, pw = sys.argv[1:4]
API = sys.argv[4] if len(sys.argv) > 4 else 'http://127.0.0.1:3300'
HOST = f'{slug}.ecms.localhost'
TOKEN = None

def call(method, path, body=None, raw=None, ctype='application/json', extra=None):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(API + path, data=data, method=method)
    req.add_header('Host', HOST); req.add_header('X-ECMS', '1'); req.add_header('Accept-Language', 'ar')
    if data is not None: req.add_header('Content-Type', ctype)
    if TOKEN: req.add_header('Authorization', 'Bearer ' + TOKEN)
    for k, v in (extra or {}).items(): req.add_header(k, v)
    try:
        with urllib.request.urlopen(req) as r:
            t = r.read(); return json.loads(t) if t and r.headers.get_content_type() == 'application/json' else t
    except urllib.error.HTTPError as e:
        raise SystemExit(f'{method} {path} -> {e.code}: {e.read()[:400]!r}')

def first(model, domain=None, search=None):
    r = call('POST', f'/api/m/{model}/search', {'domain': domain or {'and': []}, 'search': search, 'limit': 5})
    return r['records'][0] if r['records'] else None

TOKEN = call('POST', '/api/auth/login', {'login': login, 'password': pw})['accessToken']
today = datetime.date.today()
math = call('POST', '/api/m/subject', {'code': 'MATH', 'nameAr': 'رياضيات', 'nameEn': 'Mathematics', 'color': '#DC0022'})
phys = call('POST', '/api/m/subject', {'code': 'PHYS', 'nameAr': 'فيزياء', 'nameEn': 'Physics', 'color': '#444444'})
call('POST', '/api/m/subject', {'code': 'ARAB', 'nameAr': 'لغة عربية', 'nameEn': 'Arabic'})
t1 = call('POST', '/api/m/teacher', {'title': 'mr', 'nameAr': 'محمد حسن الشريف', 'nameEn': 'Mohamed Hassan', 'phone': '01011112222', 'shareType': 'percent', 'shareValue': 40})
t2 = call('POST', '/api/m/teacher', {'title': 'ms', 'nameAr': 'منى عبد الرحمن', 'nameEn': 'Mona Abdelrahman', 'phone': '01233334444', 'shareType': 'per_session', 'shareValue': 60})
room = call('POST', '/api/m/room', {'name': 'قاعة 1', 'capacity': 40})
call('POST', '/api/m/room', {'name': 'قاعة 2', 'capacity': 25})

# import the 30-student fixture (map the two unknown headers manually)
fx = pathlib.Path(__file__).resolve().parents[2] / 'e2e/fixtures/students.xlsx'
b = uuid.uuid4().hex
body = (f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="students.xlsx"\r\n'
        'Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n').encode() + fx.read_bytes() + f'\r\n--{b}--\r\n'.encode()
up = call('POST', '/api/m/student/import', raw=body, ctype=f'multipart/form-data; boundary={b}')
mapping = dict(up['suggested'])
for c in up['columns']:
    if 'تليفون البيت' in c['header']: mapping[str(c['index'])] = {'field': 'whatsapp'}
    if 'سنة الطالب' in c['header']: mapping[str(c['index'])] = {'field': 'gradeId'}
run = {'mapping': mapping, 'options': {'upsertKey': None, 'onExisting': 'skip', 'dateOrder': 'dmy', 'onError': 'skip'}}
call('POST', f"/api/import/{up['jobId']}/validate", run)
res = call('POST', f"/api/import/{up['jobId']}/commit", run)
print('students imported:', res['created'], 'failed:', res['failed'])

monthly = first('payment-plan', ['type', '=', 'monthly'])
perSession = first('payment-plan', ['type', '=', 'per_session'])
g3 = first('grade', ['nameAr', 'ilike', 'الثالث الثانوي'])
g1 = first('grade', ['nameAr', 'ilike', 'الأول الثانوي'])
start = (today - datetime.timedelta(days=40)).isoformat()
grpA = call('POST', '/api/m/group', {'name': 'رياضيات الثالث الثانوي — السبت/الثلاثاء', 'subjectId': math['id'], 'teacherId': t1['id'], 'gradeId': g3['id'],
  'roomId': room['id'], 'capacity': 30, 'startDate': start, 'defaultPlanId': monthly['id'], 'state': 'active', 'color': '#DC0022',
  'schedule': [{'day': 6, 'start': '16:00', 'end': '18:00'}, {'day': 2, 'start': '16:00', 'end': '18:00'}, {'day': today.isoweekday() % 7, 'start': '18:30', 'end': '20:00'}]})
grpB = call('POST', '/api/m/group', {'name': 'فيزياء الأول الثانوي — الأحد/الأربعاء', 'subjectId': phys['id'], 'teacherId': t2['id'], 'gradeId': g1['id'],
  'capacity': 20, 'startDate': start, 'defaultPlanId': perSession['id'], 'state': 'active',
  'schedule': [{'day': 0, 'start': '14:00', 'end': '15:30'}, {'day': 3, 'start': '14:00', 'end': '15:30'}, {'day': today.isoweekday() % 7, 'start': '12:00', 'end': '13:30'}]})
students = call('POST', '/api/m/student/search', {'limit': 30, 'order': 'id asc'})['records']
ids = [s['id'] for s in students]
call('POST', f"/api/groups/{grpA['id']}/enroll", {'studentIds': ids[:16]})
call('POST', f"/api/groups/{grpB['id']}/enroll", {'studentIds': ids[10:22]})
for g in (grpA, grpB): call('POST', f"/api/groups/{g['id']}/sessions/generate", {})
day = call('GET', f'/api/attendance/day?date={today.isoformat()}')
for s in (day if isinstance(day, list) else day.get('sessions', []))[:1]:
    sheet = call('GET', f"/api/sessions/{s['id']}/sheet")
    marks = [{'studentId': r['studentId'], 'status': ['present', 'present', 'late', 'absent', 'present', 'excused'][i % 6]} for i, r in enumerate(sheet['rows'])]
    call('PUT', f"/api/sessions/{s['id']}/attendance", {'marks': marks})
for i, sid in enumerate(ids[:8]):
    call('POST', '/api/payments', {'studentId': sid, 'amount': [300, 150, 600, 300, 200, 300, 450, 100][i], 'method': ['cash', 'vodafone_cash', 'instapay', 'cash'][i % 4]},
         extra={'Idempotency-Key': str(uuid.uuid4())})
print('seeded: groups', grpA['id'], grpB['id'], '| enrolled', len(ids[:16]) + len(ids[10:22]), '| payments 8')
