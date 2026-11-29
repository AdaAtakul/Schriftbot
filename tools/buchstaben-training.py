# Buchstaben-Erkennung für den Scan-Import trainieren (kleines CNN, 28×28, läuft in js/buchstaben.js ohne Bibliothek).
# Aufruf: python tools/buchstaben-training.py <datenordner>
# Datenordner (nicht im Repo):
#   emnist/emnist-byclass-*.gz          EMNIST ByClass, https://www.nist.gov/itl/products-and-services/emnist-dataset
#   uji/ujipenchars2.txt                UJI Pen Characters v2, CC BY 4.0, doi:10.24432/C5FG8S
#   hwcd/HWCD40.json                    HWCD, CC BY 4.0, doi:10.5281/zenodo.19553097
# Dazu die mitgelieferten Schriften (schriften/*.json, demo/demo-schrift.json) für ä ö ü ß und Satzzeichen.
# Schreibt model/buchstaben.bin (int8-Gewichte), model/buchstaben.json und tests/buchstaben-fixture.json.
# Groß/klein bei gleicher Form (c/C, o/O …) entscheidet später die Größe in der Zeile, nicht das Netz.
import gzip, json, math, random, re, sys, glob, os, time
import numpy as np
import torch, torch.nn as nn, torch.nn.functional as F
from PIL import Image, ImageDraw

DATA = sys.argv[1]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
random.seed(1); np.random.seed(1); torch.manual_seed(1)
LABELS = [*'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', *'äöüÄÖÜß', *'.,!?:;-()/+=%\'', 'none']
IDX = {c: i for i, c in enumerate(LABELS)}
XLET = set('acemnorsuvwxz')
CAP_EMNIST = 5000   # je Klasse höchstens so viele EMNIST-Bilder (Ziffern sind dort stark überzählig)

# ---------- Vereinheitlichung (genau so in js/buchstaben.js) ----------
# Ausschnitt (0..1, eng um die Tinte) seitentreu auf 20 px einpassen, mittig in 28×28, je Pixel 4×4 Stichproben.
def norm28(img):
    h, w = img.shape
    s = 20 / max(h, w)
    ox, oy = (28 - w * s) / 2, (28 - h * s) / 2
    sub = (np.arange(112) + 0.5) / 4
    xs, ys = np.floor((sub - ox) / s).astype(int), np.floor((sub - oy) / s).astype(int)
    vx, vy = (xs >= 0) & (xs < w), (ys >= 0) & (ys < h)
    big = img[np.clip(ys, 0, h - 1)][:, np.clip(xs, 0, w - 1)] * vy[:, None] * vx[None, :]
    return big.reshape(28, 4, 28, 4).mean((1, 3))

def crop(img):
    ys, xs = np.nonzero(img > 0.05)
    return img[ys.min():ys.max() + 1, xs.min():xs.max() + 1] if len(ys) else None

# Striche → Bild. unit: x-Höhe der Schrift in Punkt-Koordinaten (für die Strichdicke)
def render(strokes, unit, aug=True):
    pts = [np.array(s, float)[:, :2] for s in strokes if len(s)]
    if not pts: return None
    if aug:
        a, k, sx = math.radians(random.uniform(-8, 8)), random.uniform(-0.35, 0.3), random.uniform(0.85, 1.15)
        m = np.array([[math.cos(a) * sx, -math.sin(a) + k], [math.sin(a) * sx, math.cos(a)]])
        pts = [p @ m.T for p in pts]
    allp = np.vstack(pts)
    lo, hi = allp.min(0), allp.max(0)
    span = max(*(hi - lo), unit * 0.5)
    scale = 80 / span
    th = max(1, round((random.uniform(0.08, 0.26) if aug else 0.15) * unit * scale))
    W, H = int((hi - lo)[0] * scale) + 2 * th + 4, int((hi - lo)[1] * scale) + 2 * th + 4
    im = Image.new('L', (W, H), 0); d = ImageDraw.Draw(im)
    for p in pts:
        q = [tuple(v) for v in (p - lo) * scale + th + 2]
        if len(q) > 1: d.line(q, fill=255, width=th, joint='curve')
        for v in q: d.ellipse([v[0] - th / 2, v[1] - th / 2, v[0] + th / 2, v[1] + th / 2], fill=255)
    c = crop(np.asarray(im, float) / 255)
    return None if c is None else norm28(c)

# ---------- Quellen ----------
def emnist(part):
    def rd(name, off):
        with gzip.open(f'{DATA}/emnist/emnist-byclass-{part}-{name}-ubyte.gz') as f: return np.frombuffer(f.read(), np.uint8, offset=off)
    imgs = rd('images-idx3', 16).reshape(-1, 28, 28).transpose(0, 2, 1)
    labs = rd('labels-idx1', 8)
    mapping = {int(a): chr(int(b)) for a, b in (l.split() for l in open(f'{DATA}/emnist/emnist-byclass-mapping.txt'))}
    return imgs, [mapping[int(l)] for l in labs]

def emnist_set(part, cap):
    imgs, labs = emnist(part)
    order = np.random.permutation(len(labs))
    count, X, Y = {}, [], []
    for i in order:
        ch = labs[i]
        if count.get(ch, 0) >= cap: continue
        c = crop(imgs[i] / 255.0)
        if c is None: continue
        count[ch] = count.get(ch, 0) + 1
        X.append(norm28(c)); Y.append(IDX[ch])
    return X, Y

UJI_NAMES = {'Uuml': 'Ü', 'uuml': 'ü'}
def uji():
    out, ch, lines = [], None, open(f'{DATA}/uji/ujipenchars2.txt', encoding='latin-1').read().splitlines()
    i = 0
    while i < len(lines):
        L = lines[i]
        m = re.match(r'// (?:Non-)?ASCII char: (.*)', L)
        if m: ch = UJI_NAMES.get(m.group(1).strip(), m.group(1).strip())
        elif L.startswith('WORD'):
            sess = L.split()[2].rsplit('-', 1)[0]
            n = int(lines[i + 1].split()[1]); strokes = []
            for k in range(n):
                nums = list(map(int, lines[i + 2 + k].split('#')[1].split()))
                strokes.append(list(zip(nums[0::2], nums[1::2])))
            out.append((sess, ch, strokes)); i += 1 + n
        i += 1
    unit = {}  # x-Höhe je Schreiber: Median der Höhe der x-Buchstaben
    for sess in {s for s, _, _ in out}:
        hs = [np.ptp(np.vstack(st)[:, 1]) for s, c, st in out if s == sess and c in XLET]
        unit[sess] = float(np.median(hs)) if hs else 300
    return [(s, c, st, unit[s]) for s, c, st in out]

def hwcd():
    out = []
    for e in json.load(open(f'{DATA}/hwcd/HWCD40.json', encoding='utf8')):
        ch = str(e['character'])
        if ch not in IDX: continue
        p = np.array([[q['x'], q['y']] for q in e['points']], float)
        if len(p) < 2: continue
        step = np.hypot(*np.diff(p, axis=0).T)
        cut = np.nonzero(step > 6 * max(np.median(step), 1))[0] + 1   # Sprung = Stift abgesetzt
        strokes = [s.tolist() for s in np.split(p, cut) if len(s)]
        out.append((ch, strokes, np.ptp(p[:, 1]) * 0.6))              # nur Großbuchstaben/Ziffern: x-Höhe ≈ 0,6 Versalhöhe
    return out

def fonts():
    out = []
    for f in sorted(glob.glob(f'{ROOT}/schriften/*.json')) + [f'{ROOT}/demo/demo-schrift.json']:
        for p in json.load(open(f, encoding='utf8'))['profiles']:
            for ch, vs in p['handwriting']['glyphs'].items():
                if ch in IDX:
                    out += [(ch, v) for v in vs if v]
    return out

# Umlaut aus a/o/u: zwei Punkte darüber (Punkt = kurzer Strich)
def add_dots(strokes, unit):
    p = np.vstack([np.array(s, float)[:, :2] for s in strokes])
    (x0, y0), (x1, _) = p.min(0), p.max(0)
    w, y = x1 - x0, y0 - unit * random.uniform(0.25, 0.45)
    dot = lambda x: [(x, y), (x + unit * 0.04, y + unit * 0.03)]
    return strokes + [dot(x0 + w * random.uniform(0.2, 0.35)), dot(x0 + w * random.uniform(0.6, 0.8))]

# Zwei sich berührende Buchstaben → Klasse „none“ (verbundene Paare später aussortieren)
def touching(a, b, unit):
    pa, pb = np.vstack([np.array(s, float)[:, :2] for s in a]), np.vstack([np.array(s, float)[:, :2] for s in b])
    dx = pa[:, 0].max() - pb[:, 0].min() - unit * random.uniform(0, 0.12)
    dy = pa[:, 1].max() - pb[:, 1].max()
    return a + [[(x + dx, y + dy) for x, y in np.array(s, float)[:, :2]] for s in b]

# ß eines Schreibers aus seiner „3“: langer Stamm aus der Unterlänge, oben im Bogen hinüber in die 3
def eszett(three, unit):
    p = np.vstack([np.array(s, float)[:, :2] for s in three])
    (x0, y0), (x1, y1) = p.min(0), p.max(0)
    f = unit * random.uniform(1.4, 1.7) / max(y1 - y0, 1)
    t3 = [[((x - x0) * f + unit * 0.25, (y - y1) * f) for x, y in np.array(s, float)[:, :2]] for s in three]
    top = min(y for s in t3 for _, y in s)
    stem = [(0, unit * random.uniform(0.3, 0.6)), (0, top + unit * 0.2), (unit * 0.08, top + unit * 0.03), t3[0][0]]
    return [stem] + t3

# Kunstwörter aus Buchstaben eines Schreibers: berührend, überlappend, teils mit Verbindungsstrich.
# Ausschnitte wie beim Zerlegen in der App (senkrechte Schnitte): ganzer Buchstabe → Buchstabe,
# zwei Buchstaben oder ein halber → „none“.
DESC_L = set('gjpqy')
def word_crops(letters, unit):
    placed, x, prev = [], 0.0, None
    for ch, st in letters:
        p = np.vstack([np.array(s, float)[:, :2] for s in st])
        (lx, ly), (hx, hy) = p.min(0), p.max(0)
        dy = (unit * 0.6 if ch in DESC_L else 0) - hy
        dx = x - lx - unit * random.uniform(-0.05, 0.15)
        s2 = [[(a + dx, b + dy) for a, b in np.array(s, float)[:, :2]] for s in st]
        if prev and random.random() < 0.5: s2 = [[prev[-1][-1], s2[0][0]]] + s2  # Verbindungsstrich
        placed.append((ch, s2)); prev = s2; x = hx + dx
    a, k, sx = math.radians(random.uniform(-6, 6)), random.uniform(-0.35, 0.3), random.uniform(0.85, 1.15)
    m = np.array([[math.cos(a) * sx, -math.sin(a) + k], [math.sin(a) * sx, math.cos(a)]])
    placed = [(ch, [np.array(s) @ m.T for s in st]) for ch, st in placed]
    allp = np.vstack([s for _, st in placed for s in st]); lo, hi = allp.min(0), allp.max(0)
    scale = 30 / unit                                  # x-Höhe ≈ 30 px
    th = max(1, round(random.uniform(0.08, 0.26) * unit * scale))
    W, H = int((hi - lo)[0] * scale) + 2 * th + 4, int((hi - lo)[1] * scale) + 2 * th + 4
    im = Image.new('L', (W, H), 0); d = ImageDraw.Draw(im)
    rng = []
    for ch, st in placed:
        xs = []
        for s in st:
            q = [tuple(v) for v in (s - lo) * scale + th + 2]; xs += [v[0] for v in q]
            if len(q) > 1: d.line(q, fill=255, width=th, joint='curve')
            for v in q: d.ellipse([v[0] - th / 2, v[1] - th / 2, v[0] + th / 2, v[1] + th / 2], fill=255)
        rng.append((ch, min(xs) - th / 2, max(xs) + th / 2))
    img = (np.asarray(im, float) > 127).astype(float)
    j = lambda: random.uniform(-0.06, 0.06) * unit * scale
    def cut(x0, x1):
        a, b = max(0, int(round(x0))), min(W, int(round(x1)) + 1)
        c = crop(img[:, a:b]) if b - a > 1 else None
        return None if c is None else norm28(c)
    out = []
    for i, (ch, x0, x1) in enumerate(rng):
        out.append((cut(x0 + j(), x1 + j()), ch))
        if random.random() < 0.25 and i + 1 < len(rng): out.append((cut(x0 + j(), rng[i + 1][2] + j()), 'none'))
        if random.random() < 0.15 and x1 - x0 > 0.7 * unit * scale: out.append((cut(x0 + j(), (x0 + x1) / 2), 'none'))
    return [(c, ch) for c, ch in out if c is not None]

def build():
    t = time.time()
    X, Y = emnist_set('train', CAP_EMNIST)
    print('EMNIST', len(X), f'{time.time() - t:.0f}s')
    U, H, Fo = uji(), hwcd(), fonts()
    test_writers = {s for s, *_ in U if s.startswith('tst')}
    tr, te = [u for u in U if u[0] not in test_writers], [u for u in U if u[0] in test_writers]
    S = []  # (Striche, unit, Klasse)
    for _, ch, st, u in tr:
        if ch in IDX: S += [(st, u, ch)] * 6
        if ch in 'aouAOU': S += [(add_dots(st, u), u, {'a': 'ä', 'o': 'ö', 'u': 'ü', 'A': 'Ä', 'O': 'Ö', 'U': 'Ü'}[ch])] * 6
    for ch, st, u in H: S += [(st, u, ch)] * 4
    for ch, v in Fo: S += [(v, 1.0, ch)] * (120 if ch in 'äöüÄÖÜß.,!?:;-()/+=%\'' else 8)
    by_w = {}
    for s, ch, st, u in tr:
        if ch.isalpha(): by_w.setdefault(s, []).append((st, u))
    for _ in range(15000):
        lst = random.choice(list(by_w.values())); (a, u), (b, _) = random.choice(lst), random.choice(lst)
        S.append((touching(a, b, u), u, 'none'))
    threes = [(st, u) for _, ch, st, u in tr if ch == '3']
    for _ in range(4000):
        st, u = random.choice(threes); S.append((eszett(st, u), u, 'ß'))
    for st, u, ch in S:
        im = render(st, u)
        if im is not None: X.append(im); Y.append(IDX[ch])
    print('Einzelzeichen', len(X), f'{time.time() - t:.0f}s')
    by_wl = {}
    for s, ch, st, u in tr:
        if ch in IDX and (ch.isalnum() or ch in 'äöüÄÖÜ'): by_wl.setdefault(s, []).append((ch, st, u))
    for _ in range(30000):
        lst = random.choice(list(by_wl.values())); pick = [random.choice(lst) for _ in range(random.randint(2, 5))]
        for im, ch in word_crops([(c, st) for c, st, _ in pick], pick[0][2]):
            X.append(im); Y.append(IDX[ch])
    print('gesamt', len(X), f'{time.time() - t:.0f}s')
    Xt, Yt = emnist_set('test', 800)
    Ut = [(render(st, u, aug=False), IDX[ch]) for _, ch, st, u in te if ch in IDX]
    return (np.array(X, np.float32), np.array(Y)), (np.array(Xt, np.float32), np.array(Yt)), (np.array([a for a, _ in Ut], np.float32), np.array([b for _, b in Ut]))

class Net(nn.Module):
    def __init__(s):
        super().__init__()
        s.c1, s.c2, s.c3, s.c4 = nn.Conv2d(1, 16, 3, padding=1), nn.Conv2d(16, 32, 3, padding=1), nn.Conv2d(32, 64, 3, padding=1), nn.Conv2d(64, 96, 3, padding=1)
        s.f1, s.f2, s.drop = nn.Linear(96 * 9, 128), nn.Linear(128, len(LABELS)), nn.Dropout(0.3)
    def forward(s, x):
        x = F.max_pool2d(F.relu(s.c2(F.relu(s.c1(x)))), 2)
        x = F.max_pool2d(F.relu(s.c3(x)), 2)
        x = F.max_pool2d(F.relu(s.c4(x)), 2)
        return s.f2(s.drop(F.relu(s.f1(x.flatten(1)))))

def accuracy(net, X, Y, merge=False):
    net.eval()
    with torch.no_grad(): p = torch.cat([net(torch.from_numpy(X[i:i + 2048])[:, None]).argmax(1) for i in range(0, len(X), 2048)]).numpy()
    if merge:  # Groß/klein gleicher Form zusammen
        low = lambda i: LABELS[i].lower() if LABELS[i].lower() in 'cjkmopsuvwxyz' else LABELS[i]
        return float(np.mean([low(a) == low(b) for a, b in zip(p, Y)]))
    return float(np.mean(p == Y))

def main():
    torch.set_num_threads(os.cpu_count())
    (X, Y), (Xe, Ye), (Xu, Yu) = build()
    net, opt = Net(), None
    opt = torch.optim.Adam(net.parameters(), 2e-3)
    EPOCHS = 8
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, 3e-3, total_steps=EPOCHS * math.ceil(len(X) / 256))
    for ep in range(EPOCHS):
        net.train(); perm = torch.randperm(len(X)); t = time.time()
        for i in range(0, len(X), 256):
            b = perm[i:i + 256]
            loss = F.cross_entropy(net(torch.from_numpy(X[b.numpy()])[:, None]), torch.from_numpy(Y[b.numpy()]), label_smoothing=0.05)
            opt.zero_grad(); loss.backward(); opt.step(); sched.step()
        print(f'Epoche {ep + 1}: EMNIST {accuracy(net, Xe, Ye):.3f} (Form {accuracy(net, Xe, Ye, True):.3f}), UJI-Testschreiber {accuracy(net, Xu, Yu):.3f} (Form {accuracy(net, Xu, Yu, True):.3f}), {time.time() - t:.0f}s')
    export(net, Xu, Yu, Xe, Ye)

# int8 je Ausgabekanal; Biases und Skalen als JSON
def export(net, Xu, Yu, Xe, Ye):
    layers, blob = [], bytearray()
    for name in ['c1', 'c2', 'c3', 'c4', 'f1', 'f2']:
        m = getattr(net, name); w = m.weight.detach().numpy()
        flat = w.reshape(w.shape[0], -1)
        scale = np.abs(flat).max(1) / 127 + 1e-12
        q = np.clip(np.round(flat / scale[:, None]), -127, 127).astype(np.int8)
        m.weight.data = torch.from_numpy((q * scale[:, None]).reshape(w.shape).astype(np.float32))  # Prüfung mit quantisierten Gewichten
        layers.append({'name': name, 'shape': list(w.shape), 'offset': len(blob), 'scale': [float(f'{v:.6g}') for v in scale], 'bias': [float(f'{v:.6g}') for v in m.bias.detach().numpy()]})
        blob += q.tobytes()
    os.makedirs(f'{ROOT}/model', exist_ok=True)
    open(f'{ROOT}/model/buchstaben.bin', 'wb').write(bytes(blob))
    acc = {'emnist': round(accuracy(net, Xe, Ye), 4), 'emnistForm': round(accuracy(net, Xe, Ye, True), 4), 'uji': round(accuracy(net, Xu, Yu), 4), 'ujiForm': round(accuracy(net, Xu, Yu, True), 4)}
    json.dump({'labels': LABELS, 'layers': layers, 'accuracy': acc}, open(f'{ROOT}/model/buchstaben.json', 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
    net.eval()
    pick = list(range(0, len(Xu), max(1, len(Xu) // 6)))[:6]
    inp = np.round(Xu[pick], 4).astype(np.float32)
    with torch.no_grad(): out = net(torch.from_numpy(inp)[:, None]).numpy()
    json.dump([{'input': [float(v) for v in x.ravel()], 'logits': [round(float(v), 4) for v in o], 'label': LABELS[Yu[i]]} for i, x, o in zip(pick, inp, out)],
              open(f'{ROOT}/tests/buchstaben-fixture.json', 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
    print('exportiert', len(blob), 'Bytes', acc)

if __name__ == '__main__':
    main()
