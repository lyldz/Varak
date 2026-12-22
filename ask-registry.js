/* "Varak'a Sor" kategori, tür, kart şablonu ve simge kayıtları. Saf veri ve doğrulama. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./lucide-icons.js'));
  else root.VarakAskRegistry = factory(root.VarakLucide);
})(typeof self !== 'undefined' ? self : globalThis, function (L) {
  'use strict';

  // Sahibin kararları. outsideKnowledge: ileride açılabilir; şimdilik yapay zekâ kitap dışı bilgi eklemez.
  const RULES = Object.freeze({
    outsideKnowledge: false,
    refresh: 'onOpen', // KİTAP kategorileri ekran açılınca kendiliğinden güncellenir (düğme yok, çift istek yok)
    castLimit: 6,
    maxTags: 2,
  });
  const REAL_WORLD_RULE = '- Gerçek kişi, eser, yer ya da tarihî olaylardan yalnız kitabın metninde açıkça geçen bilgiyle söz et; kitap dışından bilgi ekleme.';

  const cat = (key, iconKey, title, extra) => Object.freeze({ key, title, iconKey, ...extra });

  // Her kitapta iskelet olarak vardır; sıra KİTAP altındaki önceliktir.
  const UNIVERSAL = Object.freeze([
    cat('kisiler', 'users', 'Kişiler', { limit: RULES.castLimit }),
    cat('olaylar', 'milestone', 'Olaylar'),
    cat('mekanlar', 'map-pin', 'Mekânlar'),
    cat('zaman', 'calendar-clock', 'Zaman Çizelgesi'),
    cat('iliskiler', 'handshake', 'İlişkiler ve Taraflar'),
    cat('kurumlar', 'landmark', 'Kurumlar ve Topluluklar'),
    cat('nesneler', 'key-round', 'Nesneler, İpuçları ve Simgeler'),
    cat('gizemler', 'search', 'Açık Sorular ve Gizemler'),
    cat('kavramlar', 'book-a', 'Kavramlar ve Sözlük'),
    cat('temalar', 'lightbulb', 'Temalar ve Motifler'),
    cat('alintilar', 'quote', 'Önemli Alıntılar ve Diyaloglar'),
    cat('gercek_baglantilar', 'globe', 'Gerçek / Tarihsel Bağlantılar', { bookTextOnly: !RULES.outsideKnowledge }),
  ]);

  // "anahtar|simge|başlık" satırları
  const group = (label, rows) => Object.freeze({ label, categories: Object.freeze(rows.map(r => cat(...r.split('|')))) });

  const GENRES = Object.freeze({
    polisiye_gerilim: group('Polisiye / gerilim', ['supheliler|fingerprint-pattern|Şüpheliler', 'deliller|search-check|İpuçları ve Deliller', 'yaniltici_izler|footprints|Yanıltıcı İzler', 'kurbanlar|link|Kurbanlar ve Bağlantılar']),
    psikolojik_gerilim: group('Psikolojik gerilim', ['anlatici_isaretleri|eye-off|Güvenilmez Anlatıcı İşaretleri', 'celisen_ifadeler|message-square-warning|Çelişen İfadeler', 'manipulasyon|scale|Manipülasyon ve Güç Dengeleri', 'gizlenen_gecmis|archive|Gizlenen Geçmiş ve Travmalar', 'maskeler|venetian-mask|İkili Yaşam ve Maskeler']),
    macera_casusluk: group('Macera / casusluk', ['gorev_zinciri|target|Görev ve Hedef Zinciri', 'operasyonlar|clipboard-list|Operasyonlar ve Planlar', 'istihbarat|radio-tower|İstihbarat Ağları ve Kod Adları', 'ekipmanlar|briefcase|Araçlar ve Ekipmanlar', 'kostebekler|user-x|Köstebekler ve İhanet']),
    korku_gotik: group('Korku / gotik', ['tehdit_kurallari|skull|Tehdidin Kuralları', 'lanet_efsane|scroll-text|Lanet, Efsane ve Köken', 'lanetli_mekan|castle|Kapalı ve Lanetli Mekân', 'kehanet_uyarilar|triangle-alert|Uyarı İşaretleri ve Kehanetler', 'kayiplar|ghost|Kayıplar ve Hayatta Kalanlar']),
    distopya_postapokaliptik: group('Distopya / kıyamet sonrası', ['toplum_duzeni|network|Toplumsal Düzen ve Kastlar', 'yasaklar|ban|Yasaklar ve Kontrol', 'kit_kaynaklar|package|Kıt Kaynaklar', 'direnis|flame|Direniş', 'cokus|cloud-lightning|Çöküşün Nedeni']),
    bilim_kurgu_fantastik: group('Bilim kurgu / fantastik', ['dunya_kurallari|book-marked|Dünya Kuralları', 'teknoloji_buyu|wand-sparkles|Teknoloji ve Büyü Sistemi', 'bolgeler|earth|Gezegenler ve Bölgeler', 'hanedanlar|crown|Hanedanlar', 'irklar|dna|Irklar, Türler ve Kültürler', 'zaman_boyut|orbit|Zaman ve Boyut Kuralları', 'kadim_metinler|scroll|Kehanetler ve Kadim Metinler', 'siyasi_dengeler|swords|Siyasi Dengeler']),
    tarihi_kurgu: group('Tarihî kurgu', ['gercek_kurgu|scale|Gerçek ve Kurgu', 'donem_plani|hourglass|Dönem Arka Planı', 'sanat_eser|palette|Sanat ve Eser Referansları', 'rotalar|route|Rotalar', 'unvanlar|medal|Dönem Kurumları ve Unvanlar', 'tarihi_kisiler|user-round|Tarihî Kişiliklerin Rolü', 'sefer_akisi|flag|Strateji ve Sefer Akışı']),
    edebiyat_dram_aile: group('Edebiyat / dram / aile', ['aile_agaci|trees|Aile Ağacı', 'karakter_gelisimi|trending-up|Karakter Gelişimi', 'ic_catismalar|brain|İç Çatışmalar', 'sembolik_sahneler|sparkles|Sembolik Sahneler']),
    romantik: group('Romantik', ['iliski_evreleri|heart|İlişki Evreleri', 'engeller|heart-crack|Yanlış Anlaşılmalar ve Engeller', 'cift_bakis|eye|Çift Bakış Açısı', 'jestler|gift|Jestler ve Sözler']),
    buyume_romani: group('Büyüme romanı', ['kirilma_anlari|sprout|Olgunlaşma ve Kırılma Anları', 'rol_modeller|star|Rol Modeller', 'ilkler_sinavlar|graduation-cap|İlkler ve Sınavlar', 'kimlik_arayisi|compass|Kimlik Arayışı']),
    klasik_toplumcu: group('Klasik / toplumcu', ['toplumsal_elestiri|megaphone|Toplumsal Eleştiri', 'alegori|drama|Alegori ve Metaforlar', 'fikir_catismalari|messages-square|Fikir ve Değer Çatışmaları', 'donem_sozleri|book-type|Dönem ve Eski Kelime Notları']),
    oyku_seckisi: group('Öykü seçkisi', ['oyku_dizini|library|Öykü Dizini', 'ortak_temalar|combine|Ortak Temalar', 'tekrar_tipler|repeat|Tekrar Eden Tipler']),
    biyografi_ani: group('Biyografi / anı', ['hayat_donemleri|history|Hayat Dönemleri', 'kritik_kararlar|signpost|Kritik Kararlar', 'etkileyenler|users-round|Etkileyen Kişiler', 'tanikliklar|landmark|Tarihî Tanıklıklar', 'eserler_kirilmalar|award|Eserler, Başarılar ve Kırılmalar']),
    kurgu_disi_bilim: group('Kurgu dışı / bilim', ['ana_tezler|presentation|Ana Tezler', 'deneyler|flask-conical|Deneyler ve Kanıtlar', 'modeller|sigma|Modeller ve Formüller', 'cikarimlar|wrench|Pratik Çıkarımlar']),
    kisisel_gelisim_is: group('Kişisel gelişim / iş', ['ana_ilkeler|compass|Ana İlkeler ve Modeller', 'uygulanabilir_adimlar|list-checks|Uygulanabilir Adımlar', 'vaka_ornekleri|briefcase-business|Vaka Örnekleri', 'hatalar|circle-x|Kaçınılacak Hatalar', 'dayanak_arastirmalar|microscope|Dayandığı Araştırmalar']),
    tarih_arastirma: group('Tarih araştırması', ['neden_sonuc|git-branch|Neden–Sonuç Zinciri', 'birincil_kaynaklar|file-text|Birincil Kaynaklar', 'karsit_gorusler|split|Karşıt Görüşler', 'bulgular|chart-column|Sayısal Veriler ve Kilit Bulgular']),
    felsefe_dusunce: group('Felsefe / düşünce', ['argumanlar|gavel|Ana Argümanlar', 'kavram_ayrimlari|split|Kavram Ayrımları', 'dusunurler|graduation-cap|Atıf Yapılan Düşünürler ve Akımlar', 'itirazlar|messages-square|İtirazlar ve Yanıtlar', 'kissalar|book-open-text|Kıssalar ve Alegoriler']),
    gezi_deneme: group('Gezi / deneme', ['rota_gozlem|map|Rota ve Gözlemler', 'kultur_karsilastirma|earth|Kültürel Karşılaştırmalar', 'fikir_obekleri|boxes|Ana Fikir Öbekleri', 'atiflar|quote|Atıflar']),
    tiyatro_senaryo: group('Tiyatro / senaryo', ['perde_sahne|clapperboard|Perde ve Sahne Dizini', 'catisma_dugumu|swords|Çatışma Düğümü', 'alt_metin|layers|Alt Metin', 'sahne_degisimleri|repeat|Sahne Değişimleri']),
    siir_antoloji: group('Şiir / antoloji', ['tema_kumeleri|boxes|Tema Kümeleri', 'imge_haritasi|flower-2|İmge ve Sembol Haritası', 'bicim_uslup|music|Biçim, Ritim ve Üslup', 'dizeler|feather|Öne Çıkan Dizeler']),
  });

  const TAGS = Object.freeze({
    seri_kitap: group('Seri kitabı', ['seri_baglari|link-2|Önceki Kitaplardan Bağlar', 'donen_kisiler|user-round-check|Geri Dönen Kişiler', 'yeni_gizemler|circle-question-mark|Yeni Gizemler']),
    coklu_zaman_pov: group('Çoklu zaman / bakış açısı', ['anlatim_katmanlari|layers|Anlatım Katmanları', 'bakis_gecisleri|arrow-left-right|Bakış Açısı Geçişleri']),
    ceviri_donem: group('Çeviri / dönem dili', ['hitaplar|contact|Unvanlar, Hitaplar ve Lakaplar', 'eski_ifadeler|languages|Eski ve Yabancı İfadeler']),
    ekli_metin: group('Ekli metin', ['ek_notlar|paperclip|Dipnot, Harita ve Ek Özeti']),
  });

  // Dinamik soru kartlarının şablonları
  const tpl = (title, iconKey, hint) => Object.freeze({ title, iconKey, hint });
  const TEMPLATES = Object.freeze({
    kriz: tpl('Ana Tehdit / Merkez Kriz', 'triangle-alert', 'ana tehdit ya da merkez kriz'),
    ikili: tpl('Kilit İkili / Karakter Ekseni', 'users-round', 'kilit ikili ya da karakter ekseni'),
    mekan: tpl('Mekânsal / Bölgesel Kriz', 'map-pinned', 'bir mekâna ya da bölgeye bağlı kriz'),
    lore: tpl('Bilgi / Lore / Sistem Katmanı', 'scroll-text', 'bilgi, mitoloji ya da sistem katmanı'),
    donum: tpl('Son Dönüm Noktaları', 'milestone', 'son 3-5 bölümdeki dönüm noktaları'),
    supheli: tpl('Şüpheliler / Motivasyon Haritası', 'fingerprint-pattern', 'şüpheliler ve güdüleri'),
  });

  // Grubun türüne göre yedek simge (genel soru takımı + sabit kartlar)
  const BASE_ICONS = Object.freeze({ kisiler: 'users', gizem: 'search', mekan: 'map-pin', fikir: 'lightbulb', bolum: 'book-open', fav: 'star' });

  // Yapay zekâya gösterilen kısa liste; uygulama paketteki her geçerli adı kabul eder.
  const ICON_CHOICES = Object.freeze([...new Set(`
user user-round users users-round user-x user-check user-search user-plus contact baby person-standing accessibility hand hand-heart handshake hand-coins hand-helping heart heart-crack heart-pulse heart-handshake smile frown angry annoyed laugh meh brain ear eye eye-off footprints fingerprint-pattern venetian-mask drama ghost skull bone bot crown gem medal award trophy shield shield-alert shield-check shield-off sword swords axe bow-arrow bomb biohazard radiation siren lock lock-open key key-round puzzle target crosshair flag flag-triangle-right
house castle church landmark university school hospital hotel factory warehouse store building building-2 tent tent-tree fence door-closed door-open bed armchair lamp lamp-desk brick-wall pyramid amphora torus map map-pin map-pinned compass navigation route milestone signpost earth globe orbit telescope satellite rocket plane ship ship-wheel sailboat anchor car car-front bus train-front tram-front bike truck tractor caravan fuel
mountain mountain-snow trees tree-pine tree-palm tree-deciduous flower flower-2 rose sprout leaf clover wheat apple cherry grape carrot bean sun moon moon-star sunrise sunset cloud cloud-rain cloud-lightning cloud-fog cloud-snow snowflake wind tornado waves droplet flame flame-kindling zap rainbow umbrella thermometer bird cat dog fish rabbit squirrel turtle snail bug rat worm shell panda paw-print feather egg
book book-open book-open-text book-marked book-a book-type book-heart book-key notebook notebook-pen library bookmark scroll scroll-text newspaper file-text file-search files mail mail-open send inbox stamp pen pen-line pen-tool pencil brush paintbrush palette image camera film clapperboard music music-2 mic radio radio-tower tv phone smartphone monitor cpu keyboard printer quote message-circle message-square message-square-warning messages-square megaphone bell bell-ring languages speech type sigma pi infinity hash
search search-check scan-eye scan-search lightbulb lamp-ceiling flashlight glasses magnet microscope flask-conical flask-round test-tube test-tubes atom dna pill syringe stethoscope bandage cross ambulance scale gavel vote circle-question-mark triangle-alert octagon-alert circle-alert circle-x circle-check ban info list-checks clipboard-list kanban network workflow git-branch git-merge split merge combine layers boxes package archive trash-2 recycle repeat rotate-ccw history hourglass timer clock alarm-clock calendar calendar-clock calendar-days watch trending-up trending-down chart-column chart-pie chart-line activity gauge
coins banknote wallet piggy-bank landmark briefcase briefcase-business shopping-bag gift party-popper cake wine beer coffee cup-soda utensils cooking-pot chef-hat shirt footprints scissors hammer wrench pickaxe shovel drill ruler anvil cog settings construction hard-hat lamp-floor cigarette dices spade club diamond swatch-book wand wand-sparkles sparkles star sparkle link link-2 unlink paperclip arrow-left-right arrow-up-down maximize shapes infinity church
graduation-cap presentation theater ticket joystick gamepad-2 volleyball dumbbell medal podium anchor life-buoy binoculars tent webcam podcast radar server database hard-drive usb plug battery lightbulb-off power fan refrigerator washing-machine bath toilet shower-head sofa table blinds mirror-round luggage backpack boxes container barrel
  `.split(/\s+/).filter(Boolean))]);

  const own = (obj, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(obj, k);

  // {primaryGenre, secondaryTags} → yalnız bilinen adlar; etiket başka bir tür de olabilir. Hiçbiri yoksa null.
  function sanitizeClassification(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const primaryGenre = own(GENRES, raw.primaryGenre) ? raw.primaryGenre : '';
    const secondaryTags = [...new Set(Array.isArray(raw.secondaryTags) ? raw.secondaryTags : [])]
      .filter(t => t !== primaryGenre && (own(GENRES, t) || own(TAGS, t))).slice(0, RULES.maxTags);
    return primaryGenre || secondaryTags.length ? { primaryGenre, secondaryTags } : null;
  }

  // Bir kitabın kategori iskeleti: evrensel + ana türün + etiketlerin kategorileri
  function categoriesFor(classification) {
    const c = sanitizeClassification(classification) || { primaryGenre: '', secondaryTags: [] };
    const out = UNIVERSAL.map(x => ({ ...x, source: 'universal' }));
    for (const name of [c.primaryGenre, ...c.secondaryTags]) {
      const source = own(TAGS, name) ? 'tag' : 'genre';
      const set = own(GENRES, name) ? GENRES[name] : own(TAGS, name) ? TAGS[name] : null;
      if (set) out.push(...set.categories.map(x => ({ ...x, source })));
    }
    return out;
  }

  // İlk geçerli ad; hiçbiri pakette yoksa 'shapes'. Model metni DOM'a girmez: yalnız paketteki çizim kullanılır.
  const resolveIcon = (...names) => names.find(n => L.has(n)) || 'shapes';
  const groupIcon = g => resolveIcon(g.iconKey, own(TEMPLATES, g.archetype) && TEMPLATES[g.archetype].iconKey, own(BASE_ICONS, g.base) && BASE_ICONS[g.base]);
  const iconSvg = name => {
    const n = resolveIcon(name);
    return `<svg class="i askLucide" data-n="${n}" viewBox="0 0 24 24" aria-hidden="true">${L.icons[n]}</svg>`;
  };

  return Object.freeze({ RULES, REAL_WORLD_RULE, UNIVERSAL, GENRES, TAGS, TEMPLATES, BASE_ICONS, ICON_CHOICES, hasTemplate: k => own(TEMPLATES, k), sanitizeClassification, categoriesFor, resolveIcon, groupIcon, iconSvg });
});
