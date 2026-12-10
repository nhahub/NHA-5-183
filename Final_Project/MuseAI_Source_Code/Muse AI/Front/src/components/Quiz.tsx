import { useMemo, useState } from "react";
import { ArrowRight, Check, Trophy, X } from "lucide-react";
import { artifacts } from "../data/museum";
import type { Lang } from "../data/types";
import { makeQuiz } from "../services/quiz";
export default function Quiz({
  visited,
  lang,
  onClose,
  onComplete,
  onScore,
}: {
  visited: string[];
  lang: Lang;
  onClose: () => void;
  onComplete: (score: number) => void;
  onScore: (score: number) => void;
}) {
  const ar = lang === "ar";
  const questions = useMemo(
    () =>
      makeQuiz(
        artifacts.filter((a) => visited.includes(a.id)),
        artifacts,
      ),
    [visited],
  );
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState<string | null>(null);
  const [correct, setCorrect] = useState(0);
  const [done, setDone] = useState(false);
  const q = questions[index];
  const score = Math.round((correct / Math.max(questions.length, 1)) * 100);
  return (
    <div className="modal-backdrop">
      <section
        className="quiz-panel"
        role="dialog"
        aria-modal="true"
        aria-label={ar ? "اختبار" : "Quiz"}
        dir={ar ? "rtl" : "ltr"}
      >
        <button
          className="icon-button close-corner"
          aria-label="Close quiz"
          onClick={onClose}
        >
          <X />
        </button>
        <div className="trophy-circle">
          <Trophy />
        </div>
        {!q ? (
          <>
            <h1>{ar ? "اكتشف قطعة أولًا" : "A little discovery first"}</h1>
            <p>
              {ar
                ? "افحص قطعة من المجموعة لبدء اختبار مبني على زيارتك."
                : "Examine an artifact to unlock questions based on your visit."}
            </p>
            <button className="gold-button" onClick={onClose}>
              {ar ? "العودة للاستكشاف" : "Continue exploring"}
            </button>
          </>
        ) : done ? (
          <>
            <div className="eyebrow">
              {ar ? "اكتمل الاختبار" : "QUIZ COMPLETE"}
            </div>
            <h1>{ar ? "أحسنت!" : "A journey well remembered."}</h1>
            <div className="score">
              {score}
              <span>%</span>
            </div>
            <p>
              {ar
                ? `${correct} إجابة صحيحة من ${questions.length}`
                : `${correct} of ${questions.length} answers correct`}
            </p>
            <button className="gold-button" onClick={() => onComplete(score)}>
              {ar ? "عرض ملخص الزيارة" : "View your journey"}
              <ArrowRight />
            </button>
          </>
        ) : (
          <>
            <div className="eyebrow">
              {ar ? "اختبر ما اكتشفته" : "TEST YOUR DISCOVERIES"} · {index + 1}{" "}
              / {questions.length}
            </div>
            <h1>{ar ? "وقت الاختبار" : "A moment of discovery"}</h1>
            <div className="quiz-progress">
              <span
                style={{ width: `${((index + 1) / questions.length) * 100}%` }}
              />
            </div>
            <div className="quiz-object">
              <img src={q.artifact.images[0].url} alt="" />
              <span>{q.artifact.name}</span>
            </div>
            <h2>
              {ar
                ? {
                    material: "من أي مادة صُنعت هذه القطعة؟",
                    dynasty: "إلى أي أسرة تنتمي هذه القطعة؟",
                    period: "إلى أي عصر تنتمي هذه القطعة؟",
                  }[q.field]
                : {
                    material: "What material was this artifact made from?",
                    dynasty: "Which dynasty does this artifact belong to?",
                    period: "Which period does this artifact belong to?",
                  }[q.field]}
            </h2>
            <div className="quiz-options">
              {q.options.map((option, i) => (
                <button
                  key={option}
                  disabled={answer !== null}
                  className={
                    answer !== null
                      ? option === q.answer
                        ? "correct"
                        : option === answer
                          ? "incorrect"
                          : ""
                      : ""
                  }
                  onClick={() => {
                    setAnswer(option);
                    if (option === q.answer) setCorrect((c) => c + 1);
                  }}
                >
                  <span>{String.fromCharCode(65 + i)}</span>
                  {option}
                  {answer !== null && option === q.answer && <Check />}
                </button>
              ))}
            </div>
            {answer !== null && (
              <div className="quiz-feedback">
                <p>
                  {answer === q.answer
                    ? ar
                      ? "إجابة صحيحة!"
                      : "Exactly right."
                    : (ar ? "الإجابة الصحيحة: " : "The correct answer is: ") +
                      q.answer}
                </p>
                <button
                  className="gold-button"
                  onClick={() => {
                    if (index === questions.length - 1) {
                      setDone(true);
                      onScore(score);
                    } else {
                      setIndex((i) => i + 1);
                      setAnswer(null);
                    }
                  }}
                >
                  {ar ? "متابعة" : "Continue"}
                  <ArrowRight />
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
