import { Hero } from './landing/Hero';
import { Features } from './landing/Features';
import { Credits } from './landing/Credits';
import { Footer } from './landing/Footer';

export default function App() {
  return (
    <>
      <Hero />
      <main>
        <Features />
        <Credits />
      </main>
      <Footer />
    </>
  );
}
