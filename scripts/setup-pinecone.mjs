/**
 * Creates the Snowglobe Pinecone 2026-10 Documents API Index
 * with BOTH BM25 full_text_search (`body`) and integrated hosted embeddings (`content`).
 *
 * Usage:
 *   PINECONE_API_KEY=pcsk_... npm run setup:pinecone
 */

const PINECONE_API_KEY = process.env.PINECONE_API_KEY;
const INDEX_NAME = process.env.PINECONE_INDEX_NAME || 'snowglobe-swarm';
const CLOUD = process.env.PINECONE_CLOUD || 'aws';
const REGION = process.env.PINECONE_REGION || 'us-east-1';

if (!PINECONE_API_KEY) {
  console.error('❌ Missing PINECONE_API_KEY. Example:');
  console.error('   PINECONE_API_KEY=pcsk_xxx npm run setup:pinecone');
  process.exit(1);
}

async function main() {
  console.log(`Creating Pinecone 2026-10 Documents Index "${INDEX_NAME}" (${CLOUD}/${REGION})...`);

  const res = await fetch('https://api.pinecone.io/indexes', {
    method: 'POST',
    headers: {
      'Api-Key': PINECONE_API_KEY,
      'Content-Type': 'application/json',
      'X-Pinecone-Api-Version': '2026-10'
    },
    body: JSON.stringify({
      name: INDEX_NAME,
      deployment: {
        deployment_type: 'managed',
        cloud: CLOUD,
        region: REGION
      },
      schema: {
        fields: {
          body: {
            type: 'string',
            full_text_search: {}
          },
          content: {
            type: 'string',
            embed: {
              model: 'llama-text-embed-v2',
              dimension: 1024,
              metric: 'cosine'
            }
          }
        }
      }
    })
  });

  const text = await res.text();
  if (!res.ok) {
    if (res.status === 409) {
      console.log(`ℹ️ Index "${INDEX_NAME}" already exists. Fetching host...`);
    } else {
      console.error(`❌ Failed (${res.status}):`, text);
      process.exit(1);
    }
  } else {
    console.log('✅ Index created!');
  }

  const desc = await fetch(`https://api.pinecone.io/indexes/${encodeURIComponent(INDEX_NAME)}`, {
    headers: {
      'Api-Key': PINECONE_API_KEY,
      'X-Pinecone-Api-Version': '2026-10'
    }
  });
  const info = await desc.json();
  console.log('\n🎉 Your Pinecone 2026-10 Documents Index is ready!');
  console.log(`   PINECONE_INDEX_NAME=${INDEX_NAME}`);
  console.log(`   PINECONE_INDEX_HOST=${info.host || '(check Pinecone console)'}`);
  console.log('\nNext step for Hack-mas Sprites:');
  console.log('   Add your Pinecone key once as a Sprites Connector in Fly.io org settings');
  console.log('   so your Sprites talk to Pinecone with ZERO keys on disk!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
