// Offline labels for the main workspace and settings.
const keys='new search projects workspace devices plugins backup skills settings memory heading auto chat agent team screen commands analyze models voice general dispatcher limits local add language motion save name placeholder looseChats noModels input output cache send close attach newProject usage'.split(' ')
const rows={
  pa:'ਪੰਜਾਬੀ|ਨਵੀਂ ਗੱਲਬਾਤ|ਗੱਲਬਾਤ ਲੱਭੋ|ਪ੍ਰੋਜੈਕਟ|ਕਾਰਜ ਖੇਤਰ|ਡਿਵਾਈਸ|ਪਲੱਗਇਨ|ਬੈਕਅੱਪ|ਹੁਨਰ|ਸੈਟਿੰਗਾਂ|ਮੈਮੋਰੀ|ਮੈਂ ਕਿਵੇਂ ਮਦਦ ਕਰ ਸਕਦਾ ਹਾਂ?|ਆਟੋ|ਗੱਲਬਾਤ|ਏਜੰਟ|ਟੀਮ|ਸਕ੍ਰੀਨ|ਕਮਾਂਡਾਂ|ਫ਼ਾਈਲ ਦਾ ਵਿਸ਼ਲੇਸ਼ਣ|ਮਾਡਲ|ਆਵਾਜ਼ ਰਾਹੀਂ ਇਨਪੁੱਟ|ਆਮ|ਸੰਚਾਲਕ|ਹੱਦਾਂ|ਸਥਾਨਕ|ਮਾਡਲ ਜੋੜੋ|ਭਾਸ਼ਾ|ਸ਼ੁਰੂਆਤੀ ਸਕ੍ਰੀਨ ਉੱਤੇ ਐਨੀਮੇਸ਼ਨ|ਸੰਭਾਲੋ|ਨਾਮ|Mygent ਨੂੰ ਕੁਝ ਵੀ ਪੁੱਛੋ…|ਹੋਰ ਗੱਲਬਾਤ|ਮਾਡਲ ਚੁਣੋ|ਇਨਪੁੱਟ|ਆਉਟਪੁੱਟ|ਕੈਸ਼|ਭੇਜੋ|ਬੰਦ ਕਰੋ|ਫ਼ਾਈਲਾਂ ਜੋੜੋ|ਨਵਾਂ ਪ੍ਰੋਜੈਕਟ|ਵਰਤੋਂ',
  mr:'मराठी|नवीन चॅट|चॅट शोधा|प्रकल्प|कार्यक्षेत्र|उपकरणे|प्लगइन|बॅकअप|कौशल्ये|सेटिंग्ज|स्मृती|मी कशी मदत करू?|स्वयंचलित|चॅट|एजंट|संघ|स्क्रीन|आदेश|फाइलचे विश्लेषण|मॉडेल|आवाजाद्वारे इनपुट|सामान्य|समन्वयक|मर्यादा|स्थानिक|मॉडेल जोडा|भाषा|प्रारंभ स्क्रीनवर अ‍ॅनिमेशन|जतन करा|नाव|Mygent ला काहीही विचारा…|इतर चॅट|मॉडेल निवडा|इनपुट|आउटपुट|कॅशे|पाठवा|बंद करा|फाइल जोडा|नवीन प्रकल्प|वापर',
  te:'తెలుగు|కొత్త చాట్|చాట్‌లను వెతకండి|ప్రాజెక్టులు|పని స్థలం|పరికరాలు|ప్లగిన్‌లు|బ్యాకప్‌లు|నైపుణ్యాలు|సెట్టింగ్‌లు|మెమరీ|నేనెలా సహాయం చేయగలను?|ఆటో|చాట్|ఏజెంట్|బృందం|స్క్రీన్|ఆదేశాలు|ఫైల్ విశ్లేషణ|మోడల్‌లు|వాయిస్ ఇన్‌పుట్|సాధారణం|సమన్వయకర్త|పరిమితులు|స్థానికం|మోడల్ జోడించండి|భాష|ప్రారంభ తెరపై యానిమేషన్|సేవ్ చేయండి|పేరు|Mygent ను ఏదైనా అడగండి…|ఇతర చాట్‌లు|మోడల్ ఎంచుకోండి|ఇన్‌పుట్|అవుట్‌పుట్|కాష్|పంపండి|మూసివేయండి|ఫైళ్లను జోడించండి|కొత్త ప్రాజెక్ట్|వినియోగం',
  ta:'தமிழ்|புதிய உரையாடல்|உரையாடல்களைத் தேடு|திட்டங்கள்|பணியிடம்|சாதனங்கள்|செருகுநிரல்கள்|காப்புப்பிரதிகள்|திறன்கள்|அமைப்புகள்|நினைவகம்|நான் எப்படி உதவலாம்?|தானியங்கி|உரையாடல்|முகவர்|குழு|திரை|கட்டளைகள்|கோப்பைப் பகுப்பாய்வு செய்|மாதிரிகள்|குரல் உள்ளீடு|பொது|ஒருங்கிணைப்பாளர்|வரம்புகள்|உள்ளூர்|மாதிரியைச் சேர்|மொழி|தொடக்கத் திரை அசைவூட்டம்|சேமி|பெயர்|Mygent இடம் எதையும் கேளுங்கள்…|பிற உரையாடல்கள்|மாதிரியைத் தேர்ந்தெடு|உள்ளீடு|வெளியீடு|தற்காலிகச் சேமிப்பு|அனுப்பு|மூடு|கோப்புகளைச் சேர்|புதிய திட்டம்|பயன்பாடு',
  ur:'اردو|نئی گفتگو|گفتگو تلاش کریں|منصوبے|کام کی جگہ|آلات|پلگ انز|بیک اپ|مہارتیں|ترتیبات|یادداشت|میں کیا مدد کر سکتا ہوں؟|خودکار|گفتگو|ایجنٹ|ٹیم|اسکرین|احکامات|فائل کا تجزیہ|ماڈلز|صوتی ان پٹ|عمومی|رابطہ کار|حدود|مقامی|ماڈل شامل کریں|زبان|ابتدائی اسکرین پر حرکت|محفوظ کریں|نام|Mygent سے کچھ بھی پوچھیں…|دیگر گفتگو|ماڈل منتخب کریں|ان پٹ|آؤٹ پٹ|کیش|بھیجیں|بند کریں|فائلیں شامل کریں|نیا منصوبہ|استعمال',
  yue:'粵語|開新對話|搵對話|項目|工作區|裝置|外掛程式|備份|技能|設定|記憶|有咩可以幫到你？|自動|對話|代理|團隊|畫面|指令|分析檔案|模型|語音輸入|一般|調度器|上限|本機|加入模型|語言|啟用首頁動畫|儲存|名稱|有咩想問 Mygent？|其他對話|揀個模型|輸入|輸出|快取|傳送|關閉|加入檔案|開新項目|用量',
  jv:'Basa Jawa|Obrolan anyar|Goleki obrolan|Proyèk|Papan kerja|Piranti|Plugin|Salinan serep|Katrampilan|Setèlan|Memori|Apa sing bisa dakbantu?|Otomatis|Obrolan|Agen|Tim|Layar|Préntah|Analisis berkas|Modhèl|Input swara|Umum|Koordinator|Wates|Lokal|Tambah modhèl|Basa|Animasi layar wiwitan|Simpen|Jeneng|Takon apa waé marang Mygent…|Obrolan liyané|Pilih modhèl|Input|Output|Cache|Kirim|Tutup|Tambah berkas|Proyèk anyar|Panganggoné',
  wuu:'吴语|新开对话|寻对话|项目|工作区|设备|插件|备份|技能|设置|记忆|有啥事体我好帮侬？|自动|对话|智能体|团队|屏幕|命令|分析文件|模型|语音输入|常规|调度器|限额|本地|添加模型|语言|打开启动画面动画|保存|名称|有啥问题问 Mygent…|别个对话|选只模型|输入|输出|缓存|发送|关闭|添加文件|新开项目|用量',
  en:'English|New chat|Search chats|Projects|Workspace|Devices|Plugins|Backups|Skills|Settings|Memory|What can I help with?|Auto|Chat|Agent|Team|Screen|Commands|Analyze a file|Models|Voice input|General|Dispatcher|Limits|Local|Add model|Language|Animate the start screen|Save|Name|Ask Mygent anything…|Other chats|Choose a model|Input|Output|Cache|Send|Close|Add files|New project|Usage',
  uk:'Українська|Новий чат|Пошук чатів|Проєкти|Робочий простір|Пристрої|Плагіни|Резервні копії|Навички|Налаштування|Пам’ять|Чим можу допомогти?|Авто|Чат|Агент|Команда|Екран|Команди|Аналіз файлу|Моделі|Голосове введення|Загальні|Диспетчер|Ліміти|Локальні|Додати модель|Мова|Анімація початкового екрана|Зберегти|Назва|Запитайте Mygent про будь-що…|Інші чати|Вибрати модель|Вхід|Вихід|Кеш|Надіслати|Закрити|Додати файли|Новий проєкт|Використання',
  es:'Español|Nuevo chat|Buscar chats|Proyectos|Espacio de trabajo|Dispositivos|Complementos|Copias de seguridad|Habilidades|Ajustes|Memoria|¿En qué puedo ayudarte?|Auto|Chat|Agente|Equipo|Pantalla|Comandos|Analizar un archivo|Modelos|Entrada de voz|General|Coordinador|Límites|Local|Añadir modelo|Idioma|Animar la pantalla de inicio|Guardar|Nombre|Pregunta lo que quieras a Mygent…|Otros chats|Elegir modelo|Entrada|Salida|Caché|Enviar|Cerrar|Añadir archivos|Nuevo proyecto|Uso',
  fr:'Français|Nouvelle discussion|Rechercher|Projets|Espace de travail|Appareils|Extensions|Sauvegardes|Compétences|Paramètres|Mémoire|Comment puis-je vous aider ?|Auto|Discussion|Agent|Équipe|Écran|Commandes|Analyser un fichier|Modèles|Saisie vocale|Général|Coordinateur|Limites|Local|Ajouter un modèle|Langue|Animer l’écran d’accueil|Enregistrer|Nom|Posez une question à Mygent…|Autres discussions|Choisir un modèle|Entrée|Sortie|Cache|Envoyer|Fermer|Ajouter des fichiers|Nouveau projet|Utilisation',
  de:'Deutsch|Neuer Chat|Chats durchsuchen|Projekte|Arbeitsbereich|Geräte|Plugins|Sicherungen|Fähigkeiten|Einstellungen|Gedächtnis|Wie kann ich helfen?|Auto|Chat|Agent|Team|Bildschirm|Befehle|Datei analysieren|Modelle|Spracheingabe|Allgemein|Koordinator|Limits|Lokal|Modell hinzufügen|Sprache|Startbildschirm animieren|Speichern|Name|Frag Mygent etwas…|Weitere Chats|Modell auswählen|Eingabe|Ausgabe|Cache|Senden|Schließen|Dateien hinzufügen|Neues Projekt|Nutzung',
  pt:'Português|Novo chat|Pesquisar chats|Projetos|Espaço de trabalho|Dispositivos|Plugins|Backups|Habilidades|Configurações|Memória|Como posso ajudar?|Auto|Chat|Agente|Equipe|Tela|Comandos|Analisar arquivo|Modelos|Entrada de voz|Geral|Coordenador|Limites|Local|Adicionar modelo|Idioma|Animar a tela inicial|Salvar|Nome|Pergunte algo ao Mygent…|Outros chats|Escolher modelo|Entrada|Saída|Cache|Enviar|Fechar|Adicionar arquivos|Novo projeto|Uso',
  it:'Italiano|Nuova chat|Cerca chat|Progetti|Area di lavoro|Dispositivi|Plugin|Backup|Competenze|Impostazioni|Memoria|Come posso aiutarti?|Auto|Chat|Agente|Gruppo|Schermo|Comandi|Analizza file|Modelli|Input vocale|Generali|Coordinatore|Limiti|Locale|Aggiungi modello|Lingua|Anima la schermata iniziale|Salva|Nome|Chiedi a Mygent…|Altre chat|Scegli modello|Ingresso|Uscita|Cache|Invia|Chiudi|Aggiungi file|Nuovo progetto|Utilizzo',
  pl:'Polski|Nowy czat|Szukaj czatów|Projekty|Obszar roboczy|Urządzenia|Wtyczki|Kopie zapasowe|Umiejętności|Ustawienia|Pamięć|W czym mogę pomóc?|Auto|Czat|Agent|Zespół|Ekran|Polecenia|Analizuj plik|Modele|Wprowadzanie głosowe|Ogólne|Koordynator|Limity|Lokalne|Dodaj model|Język|Animuj ekran startowy|Zapisz|Nazwa|Zapytaj Mygent…|Inne czaty|Wybierz model|Wejście|Wyjście|Pamięć podręczna|Wyślij|Zamknij|Dodaj pliki|Nowy projekt|Użycie',
  nl:'Nederlands|Nieuwe chat|Chats doorzoeken|Projecten|Werkruimte|Apparaten|Plug-ins|Back-ups|Vaardigheden|Instellingen|Geheugen|Waarmee kan ik helpen?|Auto|Chat|Agent|Team|Scherm|Opdrachten|Bestand analyseren|Modellen|Spraakinvoer|Algemeen|Coördinator|Limieten|Lokaal|Model toevoegen|Taal|Startscherm animeren|Opslaan|Naam|Vraag Mygent iets…|Andere chats|Model kiezen|Invoer|Uitvoer|Cache|Verzenden|Sluiten|Bestanden toevoegen|Nieuw project|Gebruik',
  tr:'Türkçe|Yeni sohbet|Sohbet ara|Projeler|Çalışma alanı|Cihazlar|Eklentiler|Yedekler|Beceriler|Ayarlar|Bellek|Nasıl yardımcı olabilirim?|Oto|Sohbet|Aracı|Ekip|Ekran|Komutlar|Dosyayı analiz et|Modeller|Sesli giriş|Genel|Koordinatör|Sınırlar|Yerel|Model ekle|Dil|Başlangıç ekranını canlandır|Kaydet|Ad|Mygent’e bir şey sorun…|Diğer sohbetler|Model seç|Giriş|Çıkış|Önbellek|Gönder|Kapat|Dosya ekle|Yeni proje|Kullanım',
  ru:'Русский|Новый чат|Поиск чатов|Проекты|Рабочая область|Устройства|Плагины|Резервные копии|Навыки|Настройки|Память|Чем могу помочь?|Авто|Чат|Агент|Команда|Экран|Команды|Анализ файла|Модели|Голосовой ввод|Общие|Диспетчер|Лимиты|Локальные|Добавить модель|Язык|Анимация начального экрана|Сохранить|Название|Спросите Mygent о чём угодно…|Другие чаты|Выбрать модель|Вход|Выход|Кеш|Отправить|Закрыть|Добавить файлы|Новый проект|Использование',
  zh:'简体中文|新建对话|搜索对话|项目|工作区|设备|插件|备份|技能|设置|记忆|我能帮你什么？|自动|对话|智能体|团队|屏幕|命令|分析文件|模型|语音输入|常规|调度器|限额|本地|添加模型|语言|启用启动画面动画|保存|名称|向 Mygent 提问…|其他对话|选择模型|输入|输出|缓存|发送|关闭|添加文件|新建项目|用量',
  ja:'日本語|新しいチャット|チャットを検索|プロジェクト|ワークスペース|デバイス|プラグイン|バックアップ|スキル|設定|メモリ|何をお手伝いしましょうか？|自動|チャット|エージェント|チーム|画面|コマンド|ファイルを分析|モデル|音声入力|一般|ディスパッチャー|上限|ローカル|モデルを追加|言語|開始画面のアニメーション|保存|名前|Mygent に質問する…|その他のチャット|モデルを選択|入力|出力|キャッシュ|送信|閉じる|ファイルを追加|新規プロジェクト|使用量',
  ko:'한국어|새 채팅|채팅 검색|프로젝트|작업 공간|기기|플러그인|백업|스킬|설정|메모리|무엇을 도와드릴까요?|자동|채팅|에이전트|팀|화면|명령어|파일 분석|모델|음성 입력|일반|작업 관리자|한도|로컬|모델 추가|언어|시작 화면 애니메이션|저장|이름|Mygent에 질문하기…|기타 채팅|모델 선택|입력|출력|캐시|보내기|닫기|파일 추가|새 프로젝트|사용량',
  ar:'العربية|محادثة جديدة|البحث في المحادثات|المشاريع|مساحة العمل|الأجهزة|الإضافات|النسخ الاحتياطية|المهارات|الإعدادات|الذاكرة|كيف يمكنني مساعدتك؟|تلقائي|محادثة|وكيل|فريق|الشاشة|الأوامر|تحليل ملف|النماذج|الإدخال الصوتي|عام|منسق المهام|الحدود|محلي|إضافة نموذج|اللغة|تحريك شاشة البدء|حفظ|الاسم|اسأل Mygent عن أي شيء…|محادثات أخرى|اختيار نموذج|الإدخال|الإخراج|ذاكرة التخزين المؤقت|إرسال|إغلاق|إضافة ملفات|مشروع جديد|الاستخدام',
  hi:'हिन्दी|नई चैट|चैट खोजें|प्रोजेक्ट|कार्यक्षेत्र|डिवाइस|प्लगइन|बैकअप|कौशल|सेटिंग्स|मेमोरी|मैं आपकी कैसे मदद कर सकता हूँ?|ऑटो|चैट|एजेंट|टीम|स्क्रीन|कमांड|फ़ाइल का विश्लेषण|मॉडल|वॉइस इनपुट|सामान्य|समन्वयक|सीमाएँ|स्थानीय|मॉडल जोड़ें|भाषा|होम स्क्रीन पर एनिमेशन|सहेजें|नाम|Mygent से कुछ भी पूछें…|अन्य चैट|मॉडल चुनें|इनपुट|आउटपुट|कैश|भेजें|बंद करें|फ़ाइलें जोड़ें|नया प्रोजेक्ट|उपयोग',
  bn:'বাংলা|নতুন চ্যাট|চ্যাট খুঁজুন|প্রকল্প|কর্মক্ষেত্র|ডিভাইস|প্লাগইন|ব্যাকআপ|দক্ষতা|সেটিংস|স্মৃতি|কীভাবে সাহায্য করতে পারি?|স্বয়ংক্রিয়|চ্যাট|এজেন্ট|দল|স্ক্রিন|কমান্ড|ফাইল বিশ্লেষণ|মডেল|ভয়েস ইনপুট|সাধারণ|সমন্বয়কারী|সীমা|স্থানীয়|মডেল যোগ করুন|ভাষা|শুরুর পর্দায় অ্যানিমেশন|সংরক্ষণ|নাম|Mygent-কে প্রশ্ন করুন…|অন্যান্য চ্যাট|মডেল বেছে নিন|ইনপুট|আউটপুট|ক্যাশ|পাঠান|বন্ধ করুন|ফাইল যোগ করুন|নতুন প্রকল্প|ব্যবহার',
  id:'Bahasa Indonesia|Obrolan baru|Cari obrolan|Proyek|Ruang kerja|Perangkat|Plugin|Cadangan|Keahlian|Pengaturan|Memori|Ada yang bisa saya bantu?|Otomatis|Obrolan|Agen|Tim|Layar|Perintah|Analisis berkas|Model|Input suara|Umum|Koordinator|Batas|Lokal|Tambah model|Bahasa|Animasi layar awal|Simpan|Nama|Tanya Mygent apa saja…|Obrolan lain|Pilih model|Masukan|Keluaran|Cache|Kirim|Tutup|Tambah berkas|Proyek baru|Penggunaan',
  vi:'Tiếng Việt|Trò chuyện mới|Tìm cuộc trò chuyện|Dự án|Không gian làm việc|Thiết bị|Tiện ích|Bản sao lưu|Kỹ năng|Cài đặt|Bộ nhớ|Tôi có thể giúp gì cho bạn?|Tự động|Trò chuyện|Tác nhân|Nhóm|Màn hình|Lệnh|Phân tích tệp|Mô hình|Nhập giọng nói|Chung|Điều phối|Giới hạn|Cục bộ|Thêm mô hình|Ngôn ngữ|Hiệu ứng màn hình chính|Lưu|Tên|Hỏi Mygent bất kỳ điều gì…|Trò chuyện khác|Chọn mô hình|Đầu vào|Đầu ra|Bộ nhớ đệm|Gửi|Đóng|Thêm tệp|Dự án mới|Mức sử dụng',
  fa:'فارسی|گفتگوی جدید|جستجوی گفتگوها|پروژه‌ها|فضای کار|دستگاه‌ها|افزونه‌ها|نسخه‌های پشتیبان|مهارت‌ها|تنظیمات|حافظه|چطور می‌توانم کمک کنم؟|خودکار|گفتگو|عامل|تیم|صفحه|دستورها|تحلیل فایل|مدل‌ها|ورودی صوتی|عمومی|هماهنگ‌کننده|محدودیت‌ها|محلی|افزودن مدل|زبان|پویانمایی صفحه آغازین|ذخیره|نام|از Mygent بپرسید…|گفتگوهای دیگر|انتخاب مدل|ورودی|خروجی|حافظه پنهان|ارسال|بستن|افزودن فایل|پروژه جدید|مصرف',
  he:'עברית|שיחה חדשה|חיפוש שיחות|פרויקטים|סביבת עבודה|מכשירים|תוספים|גיבויים|מיומנויות|הגדרות|זיכרון|איך אפשר לעזור?|אוטומטי|שיחה|סוכן|צוות|מסך|פקודות|ניתוח קובץ|מודלים|קלט קולי|כללי|מתאם משימות|מגבלות|מקומי|הוספת מודל|שפה|הנפשת מסך הפתיחה|שמירה|שם|אפשר לשאול את Mygent כל דבר…|שיחות אחרות|בחירת מודל|קלט|פלט|מטמון|שליחה|סגירה|הוספת קבצים|פרויקט חדש|שימוש'
}
const labels=new Map()
for(const [code,row] of Object.entries(rows)){
  const [name,...words]=row.split('|')
  labels.set(code,{name,words:Object.fromEntries(keys.map((key,i)=>[key,words[i]]))})
}
let language='en'
export function t(key){
  return labels.get(language).words[key]??labels.get('en').words[key]??key
}
export function initLanguage(){
  const picker=document.getElementById('language')
  try{
    const saved=localStorage.getItem('mygent.language')
    if(labels.has(saved))language=saved
  }catch{}
  picker.replaceChildren()
  for(const code of ['en','uk',...[...labels.keys()].filter(code=>code!=='en'&&code!=='uk')])
    picker.add(new Option(labels.get(code).name,code,false,code===language))
  function render(){
    document.documentElement.lang=language
    document.documentElement.dir=['ar','fa','he','ur'].includes(language)?'rtl':'ltr'
    for(const el of document.querySelectorAll('[data-t]')){
      const label=t(el.dataset.t)
      const text=[...el.childNodes].find(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim())
      if(text)text.textContent=label
      else el.append(label)
    }
    for(const [id,key] of [['prompt','placeholder'],['query','search']]){
      const el=document.getElementById(id)
      el.placeholder=t(key)
      el.setAttribute('aria-label',t(key))
      el.dir='auto'
    }
    for(const [id,key] of [['attach','attach'],['send','send'],['newProject','newProject'],['openControl','screen']]){
      const el=document.getElementById(id)
      if(!el)continue
      el.title=t(key)
      el.setAttribute('aria-label',el.title)
    }
    for(const el of document.querySelectorAll('button[data-close]')){
      el.title=t('close')
      el.setAttribute('aria-label',el.title)
    }
    const title=document.getElementById('title')
    if(title&&document.getElementById('chat')?.classList.contains('start'))title.textContent=t('new')
  }
  picker.onchange=()=>{
    language=picker.value
    try{localStorage.setItem('mygent.language',language)}catch{}
    render()
    window.dispatchEvent(new CustomEvent('mygent:language',{detail:{language}}))
  }
  render()
}
