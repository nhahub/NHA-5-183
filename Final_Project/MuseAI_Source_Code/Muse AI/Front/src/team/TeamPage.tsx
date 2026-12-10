import {
  ArrowRight,
  Box,
  BrainCircuit,
  ExternalLink,
} from "lucide-react";
import "./team.css";
import { artifacts } from '../data/museum';

export default function TeamPage() {
  return (
    <main className="team-page">
      <div className="team-glow team-glow-one" />
      <div className="team-glow team-glow-two" />
      <section className="team-shell">
        <p className="team-kicker">MuseAI · DEPI Graduation Project</p>
        <h1>Everything your team needs, in one place.</h1>
        <p className="team-intro">
          Explore the updated frontend and the virtual museum.
        </p>

        <div className="team-primary-actions">
          <a className="team-button team-button-primary" href="/museum">
            Open the virtual museum <ExternalLink size={18} />
          </a>
        </div>

        <div className="team-grid">
          <a className="team-card" href="/explore">
            <span className="team-icon">
              <BrainCircuit size={24} />
            </span>
            <span className="team-card-copy">
              <strong>Complete visitor experience</strong>
              <small>
                Computer Vision, the grounded guide, and artifact stories.
                Extra interfaces remain available as optional previews.
              </small>
            </span>
            <ArrowRight size={19} />
          </a>
          <div className="team-card team-card-static">
            <span className="team-icon">
              <Box size={24} />
            </span>
            <span className="team-card-copy">
              <strong>Package contents</strong>
              <small>
                Updated frontend, {artifacts.length} modeled exhibits, and the source dataset.
              </small>
            </span>
          </div>
        </div>

        <div className="team-note">
          <strong>Current status</strong>
          <p>
            The frontend is ready for service integration. Local previews show
            the intended behavior; your team supplies the ML models, backend,
            and bilingual CV, RAG, and Storytelling services. Voice, tours, and
            monitoring are optional extensions; Quiz is conditional on time.
          </p>
        </div>
      </section>
    </main>
  );
}
