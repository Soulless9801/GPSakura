import PageTitle from '/src/components/tools/PageTitle/PageTitle';
import ParticleNetwork from '/src/components/experiments/ParticleNetwork/ParticleNetwork';

export default function Home() {
    return (
        <>
            <PageTitle title="Sakura" description="A project manifested"/>
            <div style={{ width: "40vw", height: "10vh", maxWidth: "400px", margin: "0 auto" }}>
                <ParticleNetwork numParticles={30} connectionDistance={90} />
            </div>
        </>
    );
}
