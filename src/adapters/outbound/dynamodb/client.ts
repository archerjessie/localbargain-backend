// The DynamoDB document client. Locally (design D9) it points at DynamoDB Local, which accepts any credentials.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export function createDynamoClient(localEndpoint?: string): DynamoDBDocumentClient {
  const local = (endpoint: string) => ({ endpoint, region: 'ap-southeast-2', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } });
  return DynamoDBDocumentClient.from(new DynamoDBClient(localEndpoint ? local(localEndpoint) : {}), {
    marshallOptions: { removeUndefinedValues: true },
  });
}
