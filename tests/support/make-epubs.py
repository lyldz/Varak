"""Generate repeatable, local EPUBs without third-party content."""
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
for number in range(1, int(sys.argv[2]) + 1):
    chapters, paragraphs = [(3, 28), (8, 65), (20, 100)][(number - 1) % 3]
    chapter_ids = range(1, chapters + 1)
    entries = ''.join(f'<item id="c{i}" href="ch{i}.xhtml" media-type="application/xhtml+xml"/>' for i in chapter_ids)
    spine = ''.join(f'<itemref idref="c{i}"/>' for i in chapter_ids)
    with ZipFile(out / f'varak-{number:02}.epub', 'w') as epub:
        def write(name, text, compression=ZIP_DEFLATED):
            epub.writestr(ZipInfo(name), text, compress_type=compression)

        write('mimetype', 'application/epub+zip', 0)
        write('META-INF/container.xml', """<container version="1.0"
            xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
            <rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles>
            </container>""")
        write('content.opf', f"""<package version="3.0" unique-identifier="id" xmlns="http://www.idpf.org/2007/opf">
            <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
            <dc:identifier id="id">varak-test-{number}</dc:identifier><dc:title>Varak Test {number:02}</dc:title>
            <dc:creator>Varak Test</dc:creator><dc:language>tr</dc:language>
            <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata>
            <manifest>{entries}<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest>
            <spine>{spine}</spine></package>""")
        links = ''.join(f'<li><a href="ch{i}.xhtml">Bölüm {i}</a></li>' for i in chapter_ids)
        write('nav.xhtml', f"""<html xmlns="http://www.w3.org/1999/xhtml"
            xmlns:epub="http://www.idpf.org/2007/ops"><head><title>İçindekiler</title></head>
            <body><nav epub:type="toc"><ol>{links}</ol></nav></body></html>""")
        for i in chapter_ids:
            heading = f'Bölüm {i}'
            body = ''.join(f'<p>Paragraf {j}. Okuma deneyi için üretilen bu örnek metin '
                           'Türkçe harfler içerir. Çınarın gölgesi uzarken gökyüzü iyice açıldı. '
                           'Bugün şehirden çıkan yolcular geniş tarlaları dolaştı.</p>' for j in range(1, paragraphs + 1))
            if len(sys.argv) > 3 and sys.argv[3] == 'tts':
                # Repeated text within a single paragraph must resolve to successive ranges.
                sentence = 'Deneme metninde uzun yollar, geniş tarlalar ve küçük evler birbirini izler. '
                body = '<p>' + sentence * 80 + '</p>'
                heading = '86'
            elif len(sys.argv) > 3 and sys.argv[3] == 'tts-boundary':
                heading = '86'
                body = ('<div><p>İlk işaret: Işıl, yağmur dinince istasyona giden taş yolu seçti. '
                        'Çeşmenin yanında rüzgârın sürüklediği kâğıdı gördü.</p>'
                        '<div id="passage">“Dönüş yolunu biliyor musun?” <span>diye sordu İpek.</span>'
                        '<br/><br/>')
                for j in range(1, 61):
                    body += (f'<span>Sıra {j} — Işıl kâğıdı kaldırıp aşağıya baktığında, '
                             'gölgelerin arasından güç\u00adlükle seçilen tabelayı gördü, '
                             'bir an için oradaki yazının silinmiş olduğunu düşündü, '
                             'sonra köprüye doğru yürüdü ve kıyıda bekleyen kişiye seslendi;</span> ')
                body += ('“Buradayım!”</div><p id="after" style="break-before: column">Yeni sayfanın ilk paragrafı: '
                         'İpek köprüyü geçip çantayı bankın üzerine bıraktı.</p>'
                         '<p>Yeni sayfanın ikinci paragrafı: Işıl, trenin köprünün öteki ucundan geldiğini duydu.</p></div>')
            elif len(sys.argv) > 3 and sys.argv[3] == 'tts-div':
                # Bölüm yalnız div paragraflarından oluşur; başlık/p yoktur (gövde yedeği).
                heading = ''
                body = ''.join(
                    f'<div class="para">Paragraf {j}. Bu bölümde anlatılan olaylar {j} numaralı '
                    'kısımda farklı ayrıntılarla devam eder ve okurun dikkatini canlı tutar.</div>'
                    for j in range(1, 45))
            head = f'<h1>{heading}</h1>' if heading else ''
            write(f'ch{i}.xhtml', f"""<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Bölüm {i}</title>
                </head><body>{head}{body}</body></html>""")
