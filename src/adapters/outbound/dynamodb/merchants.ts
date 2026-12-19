import { GetCommand, PutCommand, QueryCommand, type DynamoDBDocumentClient, type QueryCommandOutput } from '@aws-sdk/lib-dynamodb';
import type { MerchantRepository } from '../../../application/ports/merchants.js';
import { merchantProfileItem, offerFromItem, offerKey, profileFromItem, profileKey } from './items.js';

function split(items: Record<string, unknown>[]) {
  return {
    profiles: items.filter((i) => i.SK === 'PROFILE').map(profileFromItem),
    offers: items.filter((i) => String(i.SK).startsWith('OFFER#')).map(offerFromItem),
  };
}

export function dynamoMerchants(db: DynamoDBDocumentClient, tableName: string): MerchantRepository {
  async function queryAll(input: ConstructorParameters<typeof QueryCommand>[0]) {
    const items: Record<string, unknown>[] = [];
    let ExclusiveStartKey: QueryCommandOutput['LastEvaluatedKey'];
    do {
      const page = await db.send(new QueryCommand({ ...input, ExclusiveStartKey }));
      items.push(...(page.Items ?? []));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }

  return {
    // shortcut: whole-partition read, fine to ~1k merchants; move to geohash keys beyond that (profiles already store geohash)
    async discoveryCandidates() {
      return split(
        await queryAll({
          TableName: tableName,
          IndexName: 'GSI2',
          KeyConditionExpression: 'GSI2PK = :discovery',
          ExpressionAttributeValues: { ':discovery': 'DISCOVERY' },
        }),
      );
    },

    // A merchant's profile and all of its offers, active or not (design D5, pattern 2). Two key queries, so the shop's
    // redemptions in the same partition are never read.
    async merchantPartition(merchantId) {
      // Query, not GetItem, so the discovery role needs only dynamodb:Query.
      const profile = profileKey(merchantId);
      const offerPrefix = offerKey(merchantId, '');
      const [profileItems, offerItems] = await Promise.all([
        queryAll({ TableName: tableName, KeyConditionExpression: 'PK = :pk AND SK = :sk', ExpressionAttributeValues: { ':pk': profile.PK, ':sk': profile.SK } }),
        queryAll({
          TableName: tableName,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :offer)',
          ExpressionAttributeValues: { ':pk': offerPrefix.PK, ':offer': offerPrefix.SK },
        }),
      ]);
      const { profiles, offers } = split([...profileItems, ...offerItems]);
      return { profile: profiles[0], offers };
    },

    async putMerchantProfile(profile) {
      await db.send(new PutCommand({ TableName: tableName, Item: merchantProfileItem(profile), ConditionExpression: 'attribute_not_exists(PK)' }));
    },

    async merchantProfileExists(merchantId) {
      const { Item } = await db.send(new GetCommand({ TableName: tableName, Key: profileKey(merchantId), ProjectionExpression: 'PK' }));
      return Item !== undefined;
    },

    async getMerchantProfile(merchantId) {
      const { Item } = await db.send(new GetCommand({ TableName: tableName, Key: profileKey(merchantId) }));
      return Item ? profileFromItem(Item) : undefined;
    },
  };
}
