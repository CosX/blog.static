---
title: Scoring elasticsearch query by date with linear function and constant score
publishedAt: 2015-11-29T23:00:00.000Z
updatedAt: 2020-12-26T14:50:59Z
tags:
  - elasticsearch
---

In one of our recent projects, my development team was asked about the possibility to score search results sorely based on dates. The query must:

* Detect documents that contain the search query
* Score documents with a newer updated date higher

## Using linear function and constant score
We decided to let a [constant score query](https://www.elastic.co/guide/en/elasticsearch/reference/current/query-dsl-constant-score-query.html) detect the query in selected fields (title, body). This will always return the same/constant score. After all relevant documents have matched, we use a [linear function](https://www.elastic.co/guide/en/elasticsearch/reference/2.1/query-dsl-function-score-query.html#function-decay) to affect the score. We have set this to decay for four years (104 weeks / 0.5 decay). 

This is our finished query:
```
{
    "query": {
      "function_score": {
        "functions": [
          {
            "linear": {
              "updated": {
                "origin": "now",
                "scale": "104w",
                "decay": 0.5
              }
            }
          }
        ],
        "query": {
          "constant_score": {
            "query": {
              "bool": {
                "should": [
                  {
                    "match_phrase": {
                      "title": {
                        "query": "{{query}}"
                      }
                    }
                  },
                  {
                    "match_phrase": {
                      "body": {
                        "query": "{{query}}"
                      }
                    }
                  }
                ]
              }
            }
          }
        }
      }
    }
  }
```

This is an implementation for ElasticSearch 1.5. Might be outdated for future implementations. 
