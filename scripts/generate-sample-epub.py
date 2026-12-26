#!/usr/bin/env python3
"""Özgün, telifsiz ve hafif (< 30 KB) Türkçe örnek EPUB (assets/sample-tr.epub) üretici."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "sample-tr.epub"

FIXED_TIME = (2026, 1, 1, 0, 0, 0)

CONTAINER_XML = """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"""

CONTENT_OPF = """<?xml version="1.0" encoding="UTF-8"?>
<package version="3.0" unique-identifier="bookid" xml:lang="tr" xmlns="http://www.idpf.org/2007/opf">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:varak-sample-tr-kagidin-sessizligi-v1</dc:identifier>
    <dc:title>Kâğıdın Sessizliği</dc:title>
    <dc:creator>Varak Okuma Defteri</dc:creator>
    <dc:language>tr</dc:language>
    <dc:publisher>Varak</dc:publisher>
    <dc:date>2026</dc:date>
    <dc:subject>Deneme</dc:subject>
    <dc:subject>Okuma</dc:subject>
    <dc:description>Okuma alışkanlığı, sakin dikkat, zaman ve kâğıdın ritmi üzerine üç kısa denemeden oluşan özgün, telifsiz örnek kitap.</dc:description>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
    <meta name="cover" content="cover-img"/>
    <meta name="varak:sample" content="1"/>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>
    <item id="cover-img" href="cover.svg" media-type="image/svg+xml" properties="cover-image"/>
    <item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>
    <item id="kunye" href="kunye.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch1" href="bolum1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="bolum2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="bolum3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="cover"/>
    <itemref idref="kunye"/>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
  </spine>
  <guide>
    <reference type="cover" title="Kapak" href="cover.xhtml"/>
    <reference type="toc" title="İçindekiler" href="nav.xhtml"/>
  </guide>
</package>
"""

TOC_NCX = """<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="tr">
  <head>
    <meta name="dtb:uid" content="urn:uuid:varak-sample-tr-kagidin-sessizligi-v1"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>Kâğıdın Sessizliği</text></docTitle>
  <navMap>
    <navPoint id="np-cover" playOrder="1"><navLabel><text>Kapak</text></navLabel><content src="cover.xhtml"/></navPoint>
    <navPoint id="np-kunye" playOrder="2"><navLabel><text>Künye</text></navLabel><content src="kunye.xhtml"/></navPoint>
    <navPoint id="np-ch1" playOrder="3"><navLabel><text>I. İlk Sayfanın Ağırlığı</text></navLabel><content src="bolum1.xhtml"/></navPoint>
    <navPoint id="np-ch2" playOrder="4"><navLabel><text>II. Günün İçinde Küçük Bir Boşluk</text></navLabel><content src="bolum2.xhtml"/></navPoint>
    <navPoint id="np-ch3" playOrder="5"><navLabel><text>III. Sakin Okumanın İzleri</text></navLabel><content src="bolum3.xhtml"/></navPoint>
  </navMap>
</ncx>
"""

NAV_XHTML = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="tr" lang="tr">
<head>
  <meta charset="UTF-8"/>
  <title>İçindekiler</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>İçindekiler</h1>
    <ol>
      <li><a href="cover.xhtml">Kapak</a></li>
      <li><a href="kunye.xhtml">Künye</a></li>
      <li><a href="bolum1.xhtml">I. İlk Sayfanın Ağırlığı</a></li>
      <li><a href="bolum2.xhtml">II. Günün İçinde Küçük Bir Boşluk</a></li>
      <li><a href="bolum3.xhtml">III. Sakin Okumanın İzleri</a></li>
    </ol>
  </nav>
</body>
</html>
"""

BOOK_CSS = """body {
  line-height: 1.7;
  margin: 0;
  padding: 0;
}
h1 {
  font-size: 1.55em;
  line-height: 1.25;
  margin: 1.4em 0 0.8em;
  font-weight: 600;
}
h2 {
  font-size: 1.15em;
  line-height: 1.35;
  margin: 1.3em 0 0.6em;
  font-weight: 600;
}
.eyebrow {
  font-size: 0.82em;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  opacity: 0.7;
  margin: 0 0 0.5em;
}
p {
  margin: 0 0 0.95em;
  text-indent: 1.2em;
}
h1 + p, h2 + p, blockquote + p, .no-indent {
  text-indent: 0;
}
blockquote {
  margin: 1.2em 0 1.2em 0.6em;
  padding: 0.2em 0 0.2em 1em;
  border-left: 2px solid currentColor;
  font-style: italic;
  opacity: 0.88;
}
blockquote p {
  text-indent: 0;
  margin: 0;
}
.colophon {
  margin-top: 2em;
  font-size: 0.92em;
}
.colophon p {
  text-indent: 0;
  margin-bottom: 0.65em;
}
.rule {
  border: 0;
  border-top: 1px solid currentColor;
  opacity: 0.25;
  margin: 1.4em 0;
}
.cover-page {
  text-align: center;
  margin: 0;
  padding: 0;
}
.cover-page img {
  max-width: 100%;
  max-height: 92vh;
  height: auto;
}
"""

COVER_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900" role="img" aria-label="Kâğıdın Sessizliği kapak görseli">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#3b261d"/>
      <stop offset="55%" stop-color="#6e3826"/>
      <stop offset="100%" stop-color="#9b4a33"/>
    </linearGradient>
    <linearGradient id="spine" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#22140f" stop-opacity="0.55"/>
      <stop offset="45%" stop-color="#ffffff" stop-opacity="0.10"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect width="600" height="900" fill="url(#bg)"/>
  <rect width="46" height="900" fill="url(#spine)"/>
  <rect x="52" y="48" width="496" height="804" rx="8" fill="none" stroke="#f5ead9" stroke-opacity="0.34" stroke-width="2"/>
  <rect x="64" y="60" width="472" height="780" rx="4" fill="none" stroke="#f5ead9" stroke-opacity="0.16" stroke-width="1"/>
  <g transform="translate(300,250)">
    <circle cx="0" cy="0" r="68" fill="#f5ead9" fill-opacity="0.10" stroke="#f5ead9" stroke-opacity="0.35" stroke-width="1.5"/>
    <path d="M-28,-18 C-14,-28 0,-20 0,-6 C0,-20 14,-28 28,-18 L28,24 C14,15 0,22 0,32 C0,22 -14,15 -28,24 Z" fill="none" stroke="#f7f0e4" stroke-width="3" stroke-linejoin="round"/>
    <line x1="0" y1="-6" x2="0" y2="32" stroke="#f7f0e4" stroke-width="2"/>
  </g>
  <text x="300" y="390" text-anchor="middle" fill="#e9cfb8" font-family="Georgia, 'Times New Roman', serif" font-size="20" letter-spacing="5">ÖRNEK KİTAP</text>
  <line x1="210" y1="422" x2="390" y2="422" stroke="#f5ead9" stroke-opacity="0.38" stroke-width="1.5"/>
  <text x="300" y="498" text-anchor="middle" fill="#fbf6ee" font-family="Georgia, 'Times New Roman', serif" font-size="56" font-weight="600">Kâğıdın</text>
  <text x="300" y="566" text-anchor="middle" fill="#fbf6ee" font-family="Georgia, 'Times New Roman', serif" font-size="56" font-weight="600">Sessizliği</text>
  <text x="300" y="632" text-anchor="middle" fill="#eedbc8" font-family="Georgia, 'Times New Roman', serif" font-size="22" font-style="italic">Okuma, zaman ve sade yaşam üzerine</text>
  <line x1="240" y1="742" x2="360" y2="742" stroke="#f5ead9" stroke-opacity="0.28" stroke-width="1"/>
  <text x="300" y="786" text-anchor="middle" fill="#f5ead9" font-family="Georgia, 'Times New Roman', serif" font-size="22" letter-spacing="2">Varak Okuma Defteri</text>
</svg>
"""

COVER_XHTML = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="tr" lang="tr">
<head>
  <meta charset="UTF-8"/>
  <title>Kapak</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body class="cover-page">
  <img src="cover.svg" alt="Kâğıdın Sessizliği — Varak Okuma Defteri"/>
</body>
</html>
"""

KUNYE_XHTML = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="tr" lang="tr">
<head>
  <meta charset="UTF-8"/>
  <title>Künye</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <section class="colophon">
    <p class="eyebrow">Künye</p>
    <h1>Kâğıdın Sessizliği</h1>
    <p><strong>Yazar:</strong> Varak Okuma Defteri</p>
    <p><strong>Tür:</strong> Özgün kısa denemeler</p>
    <p><strong>Yıl:</strong> 2026 · <strong>Dil:</strong> Türkçe</p>
    <hr class="rule"/>
    <p>Bu kitap, Varak okuyucusunun sunduğu okuma deneyimini kendi kitaplarınızı eklemeden önce hemen deneyebilmeniz için hazırlanmış özgün ve telifsiz bir örnek yayındır.</p>
    <p>Sayfanın ortasına dokunarak yazı tipini, okuma temasını, kâğıt dokusunu ve sayfa çevirme hissini değiştirebilir; alt çubuktaki süre göstergesine dokunarak bölüm ve kitap kalan süresini görebilirsiniz.</p>
    <p>Örnek kitap yalnızca bu cihazda saklanır; dış sunucularla eşitlenmez ve dilediğiniz zaman kitaplığınızdan tek dokunuşla kaldırılabilir.</p>
  </section>
</body>
</html>
"""

BOLUM1_XHTML = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="tr" lang="tr">
<head>
  <meta charset="UTF-8"/>
  <title>I. İlk Sayfanın Ağırlığı</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <p class="eyebrow">Bölüm I</p>
  <h1>İlk Sayfanın Ağırlığı</h1>
  <p>Yeni bir kitabı elimize aldığımızda ya da ekranında ilk sayfayı açtığımızda, daha ilk cümle bitmeden sessiz bir eşikten geçeriz. Günün dağınık sesleri bir adım geride kalır; satırların arasındaki boşluk, zihnin nefes alabileceği dar ama güvenli bir kıyıya dönüşür.</p>
  <p>İyi hazırlanmış bir sayfa kendini öne çıkarmaz. Harflerin boyutu, satır aralığı ve kenar boşlukları yerli yerindeyse göz, biçimi değil anlamı izler. Kâğıdın hafif dokusu veya sıcak bir krem tonu, ışığın sertliğini yumuşatır; uzun bir akşam okumasını yorucu bir çabadan çıkarıp dingin bir alışkanlığa çevirir.</p>
  <p>Çoğu zaman okumayı ertelememizin nedeni vaktimizin olmaması değil, başlangıcın gözümüzde büyümesidir. Oysa her kitap, tek bir paragrafın sakinliğiyle açılır. Bir cümleyi acele etmeden okumak, bir sonrakine geçmek için yeterli nedeni kendiliğinden doğurur.</p>
  <blockquote>
    <p>Okumak hız yarışı değildir; bir satırın yanında birkaç saniye fazla durabilmek, bazen bütün bir bölümü anlamaktan daha kalıcıdır.</p>
  </blockquote>
  <p>Sayfaları çevirdikçe ritim kurulur. Başlangıçta dışarıdaki bildirimleri, yarım kalan işleri ve akşamın planını hatırlayan zihin, üçüncü ya da dördüncü sayfada artık yalnız metnin içinde yürümeye başlar. Bu geçişin en güzel yanı zorlanmadan gerçekleşmesidir.</p>
  <p>Bir metnin size yakışan yazı tipiyle buluştuğu anı kolayca fark edersiniz. Kimi gün klasik bir tırnaklı harf ailesi cümlelere ağırlık kazandırır; kimi gün daha açık ve modern bir yazı, yorgun gözleri dinlendirir. Okuma ortamını kendinize göre ayarlamak küçük bir ayrıntı gibi görünse de sayfayla kurulan bağı derinleştirir.</p>
  <p>Kâğıdın yüzeyindeki ince damarları andıran hafif bir doku, ekranın cam soğukluğunu kırar. Göz yalnızca parlak bir zemine bakmaz; satırların üzerinde yumuşak bir dinginlikle ilerler. Satır aralığını bir kademe açtığınızda yoğun paragraflar bile ferahlar, uzun cümleler nefes alır ve okuma temposu kendiliğinden dengelenir.</p>
  <p>Sayfa çevirmenin küçük bir jesti vardır: parmağınız kenardan kayarken bir önceki düşünce yerini usulca yenisine bırakır. Akış kesilmediğinde zihin, kullandığı aracı unutur ve metnin içine yerleşir. Bazen bir kitabın sevilmesi yalnızca konusundan değil, onu okurken hissedilen bu sade rahatlıktan gelir.</p>
  <p>İlk bölümün sonunda geriye dönüp baktığınızda, birkaç dakikanın bile günü nasıl değiştirebildiğini görürsünüz. Elinizdeki metin kısa olsa da açtığı sakinlik, kitap kapandıktan sonra da bir süre odada kalır.</p>
</body>
</html>
"""

BOLUM2_XHTML = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="tr" lang="tr">
<head>
  <meta charset="UTF-8"/>
  <title>II. Günün İçinde Küçük Bir Boşluk</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <p class="eyebrow">Bölüm II</p>
  <h1>Günün İçinde Küçük Bir Boşluk</h1>
  <p>Uzun saatler boyu kesintisiz okuyabileceğimiz günler nadirdir. Çoğumuzun hayatı, kısa aralıkların ve beklenmedik bekleyişlerin etrafında şekillenir: sabah çayı demlenirken geçen beş dakika, bir vapur ya da otobüs yolculuğu, akşam ışıkları kısıldığında açılan on beş dakikalık durgunluk.</p>
  <p>Eskiden bu küçük aralıkları bir kitaba ayırmaya değmez sanırdım. Tam bir bölüm bitmeyecekse hiç açmamak daha doğru görünürdü. Fakat zamanla anladım ki okuma alışkanlığı büyük kararlarla değil, bu küçücük boşlukların düzenli biçimde korunmasıyla yaşar.</p>
  <p>Bir bölümde kaç dakikanız kaldığını bilmek de bu yüzden rahatlatıcıdır. Önünüzde yedi dakikalık bir yol varsa ve bölümün bitmesine altı dakika kalmışsa, zihin acele etmeden o kıyıya varacağını bilir. Yarım kalma kaygısı azaldıkça metne duyulan dikkat artar.</p>
  <blockquote>
    <p>Her gün on dakika okumak, yalnız iyi niyetle beklenen bir hafta sonundan her zaman daha çok sayfa çevirir.</p>
  </blockquote>
  <p>Sade bir yaşamın özü de biraz buna benzer. Gün içindeki her boşluğu yeni bir gürültüyle doldurmak zorunda değiliz. Bazen telefonu sessize alıp birkaç sayfa ilerlemek, günün geri kalanına bambaşka bir ölçü kazandırır; zihnin dağılan uçlarını yeniden toplar.</p>
  <p>İyi bir cümleye rastladığınızda onu işaretlemek, kısa bir not düşmek ya da yalnız bir yer imi bırakmak, okuru edilgen bir izleyici olmaktan çıkarır. Kitapla aranızda sessiz bir konuşma başlar. Aylar sonra o nota geri döndüğünüzde, yalnızca kitabı değil, onu okuduğunuz mevsimi de hatırlarsınız.</p>
  <p>Bazen bir yolculukta tek bir sayfayı iki kez okursunuz; çünkü pencerenin dışındaki bulutlar ya da istasyonun sesi cümlenin rengine karışır. Elektronik bir kitaplığın sessiz üstünlüğü de buradadır: ağır bir çanta taşımadan, kaldığınız satırın tam ortasından devam edebilirsiniz. Nerede olursanız olun rafınız yanınızdadır.</p>
  <p>Küçük bir okuma hedefi koymak, kendinizi zorlamak için değil, güne nazik bir ölçü kazandırmak içindir. On beş dakikalık bir seri birkaç haftaya uzandığında, biriken sayfaların şaşırtıcı toplamı sessizce ortaya çıkar. Zorlamadan kurulan alışkanlıklar en uzun ömürlü olanlardır.</p>
  <p>Günün gürültüsü dışarıda akmaya devam ederken, iki sayfa arasında açılan o küçük boşluk size aittir. Ne kadar kısa olursa olsun, düzenli korunduğunda bütün haftanın rengini yumuşatır.</p>
</body>
</html>
"""

BOLUM3_XHTML = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="tr" lang="tr">
<head>
  <meta charset="UTF-8"/>
  <title>III. Sakin Okumanın İzleri</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <p class="eyebrow">Bölüm III</p>
  <h1>Sakin Okumanın İzleri</h1>
  <p>Bir kitabı kapattığımızda aklımızda her cümle kalmaz; ama metnin bizde bıraktığı ton uzun süre silinmez. Tıpkı yağmurdan sonra toprağın kokusu gibi, dingin bir okuma oturumunun etkisi de satırların ötesine taşar.</p>
  <p>Kendi kitaplığınızı oluşturmak, yalnızca dosya biriktirmek değildir. Hangi kitapları yarım bıraktığınızı, hangilerine yılın hangi döneminde döndüğünüzü görmek, kendi okuma haritanızı çizmeye benzer. Bir rafın düzeni, okurun iç dünyasının sessiz bir yansımasıdır.</p>
  <p>Gece ışığı azaldığında koyu bir temaya geçmek, gündüz güneş altında daha aydınlık bir sayfayı seçmek, metni gözünüzün ritmine uydurmanın en doğal yoludur. Okuma aracının görevi dikkat çekmek değil, aradan çekilip sizi metinle baş başa bırakmaktır.</p>
  <blockquote>
    <p>En iyi okuma deneyimi, kullandığınız aracı unuttuğunuz ve yalnızca satırların akışını hissettiğiniz andır.</p>
  </blockquote>
  <p>Bu kısa örnek kitabın sonuna geldiniz. İsterseniz bir cümleyi seçip vurgulayabilir, içindekiler listesinden önceki bölümlere dönebilir ya da yazı ayarlarıyla kendinize en rahat gelen görünümü seçebilirsiniz.</p>
  <p>Bölümler arasında gezinirken alt çubuktaki ilerleme çizgisine dokunup farklı sayfalara hızlıca göz atabilirsiniz. Kaldığınız yeri kaybetmeden geriye dönmek ya da beğendiğiniz bir pasajı kaydetmek, uzun kitaplarda aradığınız huzuru daha ilk günden kurmanıza yardım eder.</p>
  <p>Kimi okur tek seferde uzun bölümler bitirmeyi sever, kimi ise yatmadan önce birkaç sayfa çevirerek günü kapatır. Hangi ritmi seçerseniz seçin, elinizin altında sade ve dikkat dağıtmayan bir sayfa bulunması okumaya dönmeyi kolaylaştırır.</p>
  <p>Artık kendi EPUB veya PDF kitaplarınızı ekleyerek raflarınızı doldurmaya hazırsınız. Bu örnek kitabı kitaplığınızdan sildiğinizde bir daha karşınıza çıkmaz; kitaplığınız tamamen sizin seçtiğiniz eserlerle şekillenir. İyi okumalar.</p>
</body>
</html>
"""


def build_epub(target: Path) -> int:
    target.parent.mkdir(parents=True, exist_ok=True)
    files = [
        ("META-INF/container.xml", CONTAINER_XML),
        ("OEBPS/content.opf", CONTENT_OPF),
        ("OEBPS/toc.ncx", TOC_NCX),
        ("OEBPS/nav.xhtml", NAV_XHTML),
        ("OEBPS/style.css", BOOK_CSS),
        ("OEBPS/cover.svg", COVER_SVG),
        ("OEBPS/cover.xhtml", COVER_XHTML),
        ("OEBPS/kunye.xhtml", KUNYE_XHTML),
        ("OEBPS/bolum1.xhtml", BOLUM1_XHTML),
        ("OEBPS/bolum2.xhtml", BOLUM2_XHTML),
        ("OEBPS/bolum3.xhtml", BOLUM3_XHTML),
    ]
    with ZipFile(target, "w") as zf:
        mt = ZipInfo("mimetype", date_time=FIXED_TIME)
        mt.compress_type = ZIP_STORED
        zf.writestr(mt, b"application/epub+zip")
        for name, content in files:
            zi = ZipInfo(name, date_time=FIXED_TIME)
            zi.compress_type = ZIP_DEFLATED
            zf.writestr(zi, content.encode("utf-8"), compresslevel=9)
    return target.stat().st_size


if __name__ == "__main__":
    size = build_epub(OUT)
    print(f"Generated {OUT} ({size} bytes / {size / 1024:.2f} KB)")
