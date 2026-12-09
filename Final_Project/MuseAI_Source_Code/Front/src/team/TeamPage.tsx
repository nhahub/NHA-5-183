import {
  ArrowRight,
  Box,
  BrainCircuit,
  Download,
  ExternalLink,
  Server,
} from "lucide-react";
import "./team.css";
import { artifacts } from '../data/museum';

const downloads = {
  project:
    "/team-downloads/MuseAI_Team_Project_Package.zip",
  ml: "/team-downloads/MuseAI_Team_Execution_Plan_4_Weeks_AR.pdf",
  fullStack: "/team-downloads/FRONTEND_INTEGRATION.md",
};

export default function TeamPage() {
  return (
    <main className="team-page">
      <div className="team-glow team-glow-one" />
      <div className="team-glow team-glow-two" />
      <section className="team-shell">
        <p className="team-kicker">MuseAI · DEPI Graduation Project</p>
        <h1>Everything your team needs, in one place.</h1>
        <p className="team-intro">
          Explore the updated frontend, review the new proposal, and download
          the source code, collection assets, and API integration guide for your
          team.
        </p>

        <div className="team-primary-actions">
          <a className="team-button team-button-primary" href="/museum">
            Open the virtual museum <ExternalLink size={18} />
          </a>
          <a
            className="team-button team-button-secondary"
            href={downloads.project}
            download
          >
            Download project files <Download size={18} />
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
          <a
            className="team-card"
            href={downloads.ml}
            target="_blank"
            rel="noreferrer"
          >
            <span className="team-icon">
              <BrainCircuit size={24} />
            </span>
            <span className="team-card-copy">
              <strong>Four-week delivery plan</strong>
              <small>
                Weekly roles, tools and handoffs for CV, RAG and Storytelling.
                Quiz is conditional on time.
              </small>
            </span>
            <ArrowRight size={19} />
          </a>
          <a className="team-card" href={downloads.fullStack} download>
            <span className="team-icon">
              <Server size={24} />
            </span>
            <span className="team-card-copy">
              <strong>Frontend integration guide</strong>
              <small>
                English setup instructions, endpoint contracts, and team
                ownership.
              </small>
            </span>
            <ArrowRight size={19} />
          </a>
          <a className="team-card" href="/team-downloads/PROPOSAL_FRONTEND_COVERAGE.md" download>
            <span className="team-icon"><BrainCircuit size={24} /></span>
            <span className="team-card-copy">
              <strong>Proposal compatibility review</strong>
              <small>Every ML module mapped to its frontend interface, API contract, and team acceptance checks.</small>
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
                Updated frontend, {artifacts.length} modeled exhibits, source dataset, proposal, and handoff
                guide.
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
