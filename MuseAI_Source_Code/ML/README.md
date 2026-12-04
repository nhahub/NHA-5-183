# تشغيل MuseAI على جهاز التيم

الدليل ده لتشغيل المتحف على جهاز Windows 64-bit باستخدام الـCPU. هتفتح شباكين PowerShell: واحد يشغّل الـML والـAPI، والتاني يشغّل الواجهة. الداتا والصور وأوزان الموديلات موجودة في التسليم. هتحتاج إنترنت أول مرة عشان تنزّل مكتبات التشغيل.

## ١. جهّز جهازك

نزّل **Python 3.11 نسخة 64-bit** ومعاه Python Launcher، ونزّل **Node.js 24** ومعاه npm. فكّ أو انسخ فولدر التسليم بالكامل في مكان عندك، وخلي ترتيبه كده:

```text
MuseAI_Ready/
  Front/
    package.json
    package-lock.json
  ML/
    README.md
    run.py
    API/
    CV/
    RAG/
    ...
```

افتح فولدر **MuseAI_Ready** في File Explorer. اكتب `powershell` في شريط العنوان فوق واضغط Enter. كده الأوامر هتشتغل مهما كان اسم المستخدم أو مكان الفولدر عندك. اتأكد إن النتائج بتعرض Python 3.11 وNode 24 ورقم إصدار npm:

```powershell
py -3.11 --version
node --version
npm.cmd --version
```

## ٢. ثبّت مكتبات الـML مرة واحدة

من نفس الشباك، ادخل فولدر ML واعمل بيئة خاصة بجهازك. انسخ الأوامر بالترتيب. لو أمر التثبيت رجّع خطأ، عالجه قبل ما تكمّل.

```powershell
cd .\ML
py -3.11 -m venv .venv
$python = ".\.venv\Scripts\python.exe"
& $python -m pip install --upgrade pip
& $python -m pip install --index-url https://download.pytorch.org/whl/cpu torch==2.8.0+cpu
& $python -m pip install --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cpu --only-binary=llama-cpp-python llama-cpp-python==0.3.36
& $python -m pip install numpy==2.4.6 Pillow==11.3.0 keras==3.15.1 transformers==5.22.1 sentence-transformers==6.2.0 sentencepiece==0.2.3 sacremoses==0.2.0 protobuf==6.33.6 faiss-cpu==1.12.0 scikit-learn==1.9.1 pandas==2.3.3 mlflow==3.6.0
& $python -m pip install fastapi==0.162.7 uvicorn==0.54.0 python-multipart==0.0.34
& $python run.py check
```

في آخر نتيجة، دوّر على `"status": "ok"` و`"rag_models_present": true`. الأول معناه إن الكود قدر يقرأ بيانات المشروع، والتاني إن فولدرات موديلات اللغة موجودة. لو التاني طلع `false`، راجع إن فولدر `ML/RAG/rag_models` اتنسخ بالكامل.

## ٣. شغّل الـAPI

وأنت جوّه **ML** في الشباك الأول، شغّل:

```powershell
& ".\.venv\Scripts\python.exe" -m uvicorn API.api:app --host 127.0.0.1 --port 8000 --workers 1
```

لما يظهر `Application startup complete`، افتح [فحص الخدمة](http://127.0.0.1:8000/v1/health). المفروض تشوف `"status": "ok"`. سيب الشباك ده مفتوح. لو محتاج تجرب طلبات الـAPI مباشرة افتح [صفحة Swagger](http://127.0.0.1:8000/docs).

## ٤. شغّل الواجهة

من File Explorer افتح شباك PowerShell **تاني من فولدر MuseAI_Ready**، وبعدين شغّل:

```powershell
cd .\Front
npm.cmd ci
npm.cmd run dev
```

افتح [المتحف](http://127.0.0.1:5173/explore). في التشغيل المحلي الواجهة بتوصّل الطلبات تلقائيًا للـAPI على بورت 8000. لو عندك إعداد قديم للواجهة بيفتح وضع الديمو، اضبط `VITE_MUSEAI_API_BASE_URL=/api` في `Front/.env.local` وأعد تشغيل شباك الواجهة.

## ٥. جرّب رحلة زائر

1. من صفحة Explore ارفع الصورة الموجودة في `ML/CV/dataset/images/tutankhamun/52afe9686c721bce.jpg`. دي صورة مرجعية لقناع توت عنخ آمون. المفروض يظهر سجل القطعة وتقدر تفتح قصتها.
2. اختار العربي واسأل «القطعة دي مصنوعة من إيه؟». راجع الإجابة والمصدر. أول سؤال ممكن ياخد وقت لتحميل موديل اللغة من القرص.
3. جرّب صورة تانية. لو ظهر تطابق محتمل، أكّد اختيار القطعة قبل قراءة قصتها. لو مفيش مرجع قريب كفاية، هتقدر تكمّل استكشاف المتحف.

لو استلمت **ML لوحده**، تقدر تجرب الصورة والسؤال من PowerShell داخل فولدر ML:

```powershell
$python = ".\.venv\Scripts\python.exe"
& $python run.py recognize "CV/dataset/images/tutankhamun/52afe9686c721bce.jpg" --language ar --output cv-demo.json
& $python run.py ask "القطعة دي مصنوعة من إيه؟" --cv-result cv-demo.json --language ar
```

## التشغيل المرة الجاية

افتح الشباك الأول من ML وشغّل أمر `uvicorn` في الخطوة ٣. افتح الشباك التاني من Front وشغّل `npm.cmd run dev`. لإيقاف المشروع اضغط `Ctrl+C` في كل شباك. SQLite بتحفظ بيانات الجلسات والكويز والنشاط في `ML/Dashboard/results/analytics.sqlite` بين مرات التشغيل. لوحة المتابعة موجودة على [صفحة Insights](http://127.0.0.1:5173/insights).

**لو حاجة وقفت**

- لو ظهر `No module named ...`، نفّذ أمر التثبيت المقابل في الخطوة ٢ بنفس `$python`. كل أوامر Python في الدليل بتستخدم البيئة اللي أنشأتها جوّه ML.
- لو صفحة المتحف فتحت ورفع الصورة أو السؤال فشل، جرّب رابط فحص الخدمة الأول. لو مش بيفتح، راجع رسالة الخطأ في شباك الـAPI.
- لو بورت 8000 أو 5173 مستخدم، اقفل النسخة القديمة من شباكها بـ`Ctrl+C` وشغّل المشروع تاني على البورتات المذكورة.


## مصادر الصور والموديلات

تفاصيل الإسناد لكل صورة موجودة في `CV/dataset/provenance` وسجلات الصور في `CV/model/references.json`. صور توت عنخ آمون وبيانات تعديلها موثقة في `CV/dataset/provenance/tutankhamun-commons.json`. من مصادر المجموعة Daniel Pett وأمناء المتحف البريطاني (Taweret)، وجامعة بون (Matthias Lang وPhilippe Pathé لتوابيت Ta-ir-kap، ومعهم Adriana Günzel لغطاء GV 175). شروط الصور بتختلف حسب المصدر. وصف DINOv2 من Meta ونص Apache 2.0 موجودين في `CV/vendor/MODEL_CARD.md`. بطاقات موديلات الترجمة موجودة جوّه `Language/ar-en` و`Language/en-ar-quality`.
