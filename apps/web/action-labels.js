// Short labels for the selection toolbar, chat links and manual update control.
const translations={
en:'Add to chat|Ask in side chat|Source|Side chat|Remove quote|Check for updates',
uk:'Додати в чат|Запитати в окремому чаті|Джерело|Бічний чат|Видалити цитату|Перевірити оновлення',
pa:'ਗੱਲਬਾਤ ਵਿੱਚ ਜੋੜੋ|ਵੱਖਰੀ ਗੱਲਬਾਤ ਵਿੱਚ ਪੁੱਛੋ|ਸਰੋਤ|ਵੱਖਰੀ ਗੱਲਬਾਤ|ਹਵਾਲਾ ਹਟਾਓ|ਅੱਪਡੇਟ ਲੱਭੋ',
mr:'चॅटमध्ये जोडा|वेगळ्या चॅटमध्ये विचारा|स्रोत|वेगळे चॅट|उतारा काढा|अपडेट तपासा',
te:'చాట్‌కు జోడించు|వేరే చాట్‌లో అడుగు|మూలం|వేరే చాట్|ఉల్లేఖనం తొలగించు|అప్‌డేట్‌ల కోసం చూడు',
ta:'அரட்டையில் சேர்|தனி அரட்டையில் கேள்|மூலம்|தனி அரட்டை|மேற்கோளை நீக்கு|புதுப்பிப்புகளைத் தேடு',
ur:'گفتگو میں شامل کریں|الگ گفتگو میں پوچھیں|ماخذ|الگ گفتگو|اقتباس ہٹائیں|اپ ڈیٹس دیکھیں',
yue:'加入對話|喺另一個對話問|來源|另一個對話|移除引文|檢查更新',
jv:'Tambah menyang obrolan|Takon ing obrolan liya|Sumber|Obrolan liya|Busak kutipan|Priksa nganyari',
wuu:'加入对话|到另一只对话里问|来源|另一只对话|移除引用|检查更新',
es:'Añadir al chat|Preguntar en otro chat|Origen|Chat aparte|Quitar cita|Buscar actualizaciones',
fr:'Ajouter au chat|Demander dans un autre chat|Source|Chat séparé|Retirer la citation|Rechercher des mises à jour',
de:'Zum Chat hinzufügen|Im Nebenchat fragen|Quelle|Nebenchat|Zitat entfernen|Nach Updates suchen',
pt:'Adicionar ao chat|Perguntar em outro chat|Origem|Chat separado|Remover citação|Verificar atualizações',
it:'Aggiungi alla chat|Chiedi in una chat separata|Origine|Chat separata|Rimuovi citazione|Cerca aggiornamenti',
pl:'Dodaj do czatu|Zapytaj w osobnym czacie|Źródło|Osobny czat|Usuń cytat|Sprawdź aktualizacje',
nl:'Aan chat toevoegen|In aparte chat vragen|Bron|Aparte chat|Citaat verwijderen|Controleren op updates',
tr:'Sohbete ekle|Ayrı sohbette sor|Kaynak|Ayrı sohbet|Alıntıyı kaldır|Güncellemeleri denetle',
ru:'Добавить в чат|Спросить в отдельном чате|Источник|Отдельный чат|Убрать цитату|Проверить обновления',
zh:'添加到对话|在单独的对话中提问|来源|单独对话|移除引用|检查更新',
ja:'チャットに追加|別のチャットで質問|引用元|別のチャット|引用を削除|更新を確認',
ko:'채팅에 추가|별도 채팅에서 질문|출처|별도 채팅|인용 삭제|업데이트 확인',
ar:'أضف إلى المحادثة|اسأل في محادثة جانبية|المصدر|محادثة جانبية|إزالة الاقتباس|التحقق من التحديثات',
hi:'चैट में जोड़ें|अलग चैट में पूछें|स्रोत|अलग चैट|उद्धरण हटाएँ|अपडेट देखें',
bn:'চ্যাটে যোগ করুন|আলাদা চ্যাটে জিজ্ঞাসা করুন|উৎস|আলাদা চ্যাট|উদ্ধৃতি সরান|আপডেট দেখুন',
id:'Tambahkan ke obrolan|Tanya di obrolan terpisah|Sumber|Obrolan terpisah|Hapus kutipan|Periksa pembaruan',
vi:'Thêm vào cuộc trò chuyện|Hỏi trong cuộc trò chuyện riêng|Nguồn|Trò chuyện riêng|Bỏ trích dẫn|Kiểm tra cập nhật',
fa:'افزودن به گفتگو|پرسیدن در گفتگوی جداگانه|منبع|گفتگوی جداگانه|حذف نقل‌قول|بررسی به‌روزرسانی‌ها',
he:'הוספה לצ׳אט|שאלה בצ׳אט נפרד|מקור|צ׳אט נפרד|הסרת ציטוט|בדיקת עדכונים'
}
export function actionLabels(){
  const [add,ask,source,side,remove,update]=(translations[document.documentElement.lang]||translations.en).split('|')
  return {add,ask,source,side,remove,update}
}
